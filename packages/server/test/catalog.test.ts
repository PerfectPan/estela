import type { ListSessionsResult } from "@rivus/estela-core";
import { ok } from "@rivus/agent-kit/catalog";
import { createNodePlatform } from "@rivus/agent-kit/node";
import { CURRENT_TRACE_ID } from "@rivus/estela-core";
import { snapshotPricing } from "@rivus/estela-kernel";
import { cp, mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { listSessionPage } from "../src/agent-tools/session-list.ts";
import { SessionCatalog } from "../src/catalog/session-catalog.ts";
import { createEstelaCore } from "../src/core/estela-core.ts";
import { openSessionIndex, type OpenIndexOptions, type SessionIndex } from "../src/index/index.ts";
import { loadSession } from "../src/sessions/load.ts";
import { serverRedaction } from "../src/sessions/redaction.ts";
import { oneLine } from "../src/sessions/target.ts";
import { fixturePath, makeAdapter, reqEv, tempBag, txOf, userEv } from "./support/helpers.ts";

const bag = tempBag("cat-int-");
afterEach(() => bag.clean());

const openIndex = (opts: OpenIndexOptions): SessionIndex => {
  const h = openSessionIndex(opts);
  if (h.status !== "open") {
    throw new Error(h.status);
  }
  return h;
};

function fakeAd(home: string, loads: string[]) {
  return makeAdapter(
    "fake",
    [join(home, "sessions")],
    async function* (_p, dir) {
      for (const name of (await readdir(dir)).filter((n) => n.endsWith(".jsonl")).toSorted()) {
        const path = join(dir, name);
        if (name.startsWith("bad")) {
          const error = { _tag: "ReadFailed" as const, path, message: `fake: ${path}:4: unknown format generation` };
          yield { ref: { agent: "fake", path }, error };
          continue;
        }
        const [title, mtime] = [await readFile(path, "utf8"), (await stat(path)).mtimeMs];
        yield { ref: { agent: "fake", path }, title, firstPrompt: title, lastActiveAt: mtime, sizeBytes: 1 };
      }
    },
    async (_p, ref) => {
      loads.push(ref.path);
      return ok(txOf("fake", ref.path, [userEv("u", 0, "hi"), reqEv("r", 1)]));
    }
  );
}

async function searchContent(cat: SessionCatalog, query: string, since?: number): Promise<ListSessionsResult> {
  let res = await cat.listSessions({ query, since });
  for (let i = 0; res.content.status === "results" && res.content.pending && i < 20; i++) {
    res = await cat.listSessions({ query, since });
  }
  return res;
}

describe("catalog caching, DATABASE_AGENTS, and browser content search", () => {
  it("reuses cache across restarts, recomputes on edit/prices, recovers Infinity TPS, and aligns openPath", async () => {
    const home = await bag.dir();
    await mkdir(join(home, "sessions"), { recursive: true });
    const write = async (n: string, t: string) => {
      const p = join(home, "sessions", n);
      await writeFile(p, t);
      return p;
    };
    await write("a.jsonl", "Alpha");
    const changed = await write("b.jsonl", "Beta");
    await utimes(changed, 1_758_000_000.123_456, 1_758_000_000.123_456);
    const [file, plat, loads] = [join(home, "index.sqlite"), createNodePlatform({ home, env: {} }), [] as string[]];
    const adapters = { fake: fakeAd(home, loads) };
    const makeCat = (extra: ConstructorParameters<typeof SessionCatalog>[0] = {}) => {
      const index = extra.index ?? openIndex({ summaryVersion: 1, file });
      return bag.own(new SessionCatalog({ platform: plat, adapters, index, ...extra }));
    };

    const c1 = makeCat();
    await c1.whenIdle();
    c1.close();
    expect(loads).toHaveLength(2);

    const c2 = makeCat();
    const cached = await c2.listSessions();
    await c2.discovered();
    expect(await c2.listSessions({ since: cached.revision })).toMatchObject({ rows: [], complete: false, removed: [] });
    c2.close();

    await writeFile(changed, "Beta, edited");
    const c3 = makeCat({ deferSummaries: true });
    const b3 = await c3.listSessions();
    await c3.discovered();
    expect((await c3.listSessions({ since: b3.revision })).rows.map((r) => [r.title, r.state])).toEqual([
      ["Beta, edited", "pending"]
    ]);
    c3.close();

    const idx = openIndex({ summaryVersion: 1, file });
    const oldCost = { status: "no-usage" as const, prices: "old" };
    idx.putSummaries(idx.rows().map((r) => ({ ...r, summary: { ...r.summary, cost: oldCost }, prompts: [] })));
    idx.close();
    const prevLoads = loads.length;
    const rep = makeCat();
    expect((await rep.listSessions()).rows[0]?.state).toBe("pending");
    await rep.whenIdle();
    expect((await rep.listSessions()).pricesVersion).toBe(snapshotPricing().version);
    expect(loads.length).toBeGreaterThan(prevLoads);
    rep.close();

    const [bad, blocker] = [await write("bad.jsonl", "x"), join(home, "cache-file")];
    await Promise.all([write("u.jsonl", "Über die Tests"), writeFile(blocker, "")]);
    const fbPlat = createNodePlatform({ home, env: { XDG_CACHE_HOME: blocker } });
    const fb = bag.own(new SessionCatalog({ platform: fbPlat, adapters: { fake: fakeAd(home, []) }, redacts: false }));
    expect(fb.indexUnavailable).toContain("~");
    expect(fb.indexUnavailable).not.toContain(home);
    await fb.whenIdle();
    const failed = (await fb.listSessions()).rows.find((r) => r.state === "failed")!;
    expect(failed.lastActiveAt).toBeCloseTo((await stat(bad)).mtimeMs, 3);
    expect((await fb.listSessions({ query: "ÜBER" })).matches).toHaveLength(1);
    expect(oneLine("Fix\u202E txt.exe\u200B the\nbug\t now")).toBe("Fix txt.exe the bug now");

    const cHome = await bag.dir("open-");
    const pDir = join(cHome, ".claude/projects/app");
    await mkdir(pDir, { recursive: true });
    const pPath = join(pDir, "session.jsonl");
    await cp(fixturePath("claude-code", "plain/session.jsonl"), pPath);
    const cPlat = createNodePlatform({ home: cHome, env: {} });
    const cCat = bag.own(new SessionCatalog({ platform: cPlat, noIndex: true, deferSummaries: true }));
    const trace = await loadSession({ path: pPath }, { platform: cPlat });
    const opened = cCat.openPath({ path: pPath }, trace);
    expect((await cCat.listSessions()).rows.map((r) => r.traceId)).toEqual([opened]);
    const core = createEstelaCore({ platform: cPlat, redacts: true, resolve: (id) => cCat.resolve(id) });
    await core.seed({ key: opened, target: { path: pPath } }, trace);
    expect((await core.store.view(CURRENT_TRACE_ID)).trace).toBe((await core.store.view(opened)).trace);

    const qHome = await bag.dir("qwen-");
    const chats = join(qHome, ".qwen/projects/demo/chats");
    await mkdir(chats, { recursive: true });
    const rawQ = await readFile(fixturePath("qwen-code", "projects/demo/chats/sess-1.jsonl"), "utf8");
    await writeFile(join(chats, "sess-1.jsonl"), rawQ.replaceAll('"duration_ms": 350', '"duration_ms": 1e-308'));
    const [qPlat, qFile] = [createNodePlatform({ home: qHome, env: {} }), join(qHome, "index.sqlite")];
    const q1 = new SessionCatalog({ platform: qPlat, index: openIndex({ summaryVersion: 1, file: qFile }) });
    await q1.whenIdle();
    expect((await q1.listSessions()).rows[0]).not.toHaveProperty("tokensPerSecond");
    q1.close();
    const qIdx = openIndex({ summaryVersion: 1, file: qFile });
    const inf = { tokensPerSecond: Number.POSITIVE_INFINITY };
    qIdx.putSummaries(qIdx.rows().map((r) => ({ ...r, summary: { ...r.summary, ...inf }, prompts: [] })));
    expect(qIdx.rows()[0]?.summary).toBeUndefined();
    qIdx.close();
    const q2Idx = openIndex({ summaryVersion: 1, file: qFile });
    const q2 = bag.own(new SessionCatalog({ platform: qPlat, index: q2Idx, deferSummaries: true }));
    q2.resumeSummaries();
    await q2.whenIdle();
    expect((await q2.listSessions()).rows[0]).toMatchObject({ state: "ready" });
  });

  it.each(["opencode", "zcode", "dim"] as const)(
    "keys %s shared-DB rows by per-session last write across WAL updates",
    async (agent) => {
      const home = await bag.dir("db-");
      const root = join(home, "sessions");
      await mkdir(root);
      const dbPath = join(root, "sessions.db");
      await writeFile(dbPath, "unchanged");
      const state = { counts: [1, 2], stamps: [100, 200], loads: [] as string[] };
      const adapter = makeAdapter(
        agent,
        [root],
        async function* () {
          for (let i = 0; i < state.counts.length; i++) {
            yield { ref: { agent, path: dbPath, sessionId: String(i) }, lastActiveAt: state.stamps[i]!, sizeBytes: 0 };
          }
        },
        async (_p, ref) => {
          state.loads.push(ref.sessionId!);
          const evs = Array.from({ length: state.counts[Number(ref.sessionId)]! }, (_, i) =>
            reqEv(String(i), i, {}, { source: { file: dbPath, offset: 0, length: 0, line: 1 } })
          );
          return ok(txOf(agent, ref.sessionId!, evs));
        }
      );
      const [file, plat] = [join(home, "index.sqlite"), createNodePlatform({ home, env: {} })];
      const open = () => {
        const index = openIndex({ file, summaryVersion: 1 });
        return bag.own(new SessionCatalog({ platform: plat, adapters: { [agent]: adapter }, index }));
      };
      const c1 = open();
      await c1.whenIdle();
      const before = (await c1.listSessions()).rows;
      c1.close();

      const c2 = open();
      const cached = await c2.listSessions();
      await c2.discovered();
      expect((await c2.listSessions({ since: cached.revision })).rows).toEqual([]);
      c2.close();

      state.loads.length = 0;
      state.counts[1] = 3;
      state.stamps[1] = 300;
      await writeFile(`${dbPath}-wal`, "wal");
      const c3 = open();
      await c3.whenIdle();
      expect(state.loads).toEqual(["1"]);
      const after = (await c3.listSessions()).rows;
      expect(after.map((r) => (r.state === "ready" ? (r.requests ?? 0) : 0)).toSorted((a, b) => a - b)).toEqual([1, 3]);
      const idOf = (rows: typeof after) => rows.find((r) => r.state === "ready" && r.requests === 1)?.traceId;
      expect(idOf(after)).toBe(idOf(before));
    }
  );

  it("supports browser content search, redacts across byte limits, resolves aliased hits, and honors opt-out/reindex", async () => {
    const home = await bag.dir("content-");
    const dir = join(home, ".claude/projects/plain");
    await cp(fixturePath("claude-code", "plain"), dir, { recursive: true });
    const [path, plat] = [join(dir, "session.jsonl"), createNodePlatform({ home, env: {} })];
    const open = async (
      opts: { contentIndex?: boolean; noIndex?: boolean; redacts?: boolean; index?: SessionIndex } = {}
    ) => {
      const c = bag.own(new SessionCatalog({ platform: plat, ...opts }));
      await c.whenIdle();
      return c;
    };

    const cat = await open();
    const listed = await cat.listSessions();
    const tid = listed.rows[0]!.traceId;
    const queries: [string, string][] = [
      ["SUITE FAILED", "assistant"],
      ["test command", "reasoning"],
      ["1 failed", "tool_result"]
    ];
    for (const [query, kind] of queries) {
      const found = await searchContent(cat, query, listed.revision);
      expect(found.matches).toEqual([tid]);
      expect(found.rows).toEqual([]);
      expect(found.content).toMatchObject({ status: "results", hits: [{ traceId: tid, kind }] });
      expect((await listSessionPage(cat, { query }, serverRedaction(home))).total).toBe(0);
    }
    for (const disabled of [await open({ contentIndex: false }), await open({ noIndex: true })]) {
      expect(await searchContent(disabled, "suite failed")).toMatchObject({
        matches: [],
        content: { status: "disabled" }
      });
      expect((await searchContent(disabled, "run the tests")).matches).toHaveLength(1);
    }

    const [secret, before] = ["sk-" + "a".repeat(40), await readFile(path, "utf8")];
    const prefix = `${"a".repeat(5000)} ${secret} ${home}/result 诊断标记`;
    const pad = "x".repeat(8192 - Buffer.byteLength(serverRedaction(home).text(prefix)) - 12);
    const edited = before
      .replace('"The suite failed."', () => JSON.stringify(`${prefix}${pad} ${secret}`))
      .replace('"uuid":"a2"', '"uuid":"@e0"');
    await writeFile(path, edited);

    const inspectIdx = openIndex({ file: join(home, "inspect.sqlite"), summaryVersion: 1 });
    const rCat = await open({ redacts: false, index: inspectIdx });
    const found = await searchContent(rCat, "诊断");
    const hit = found.content.status === "results" ? found.content.hits[0]! : undefined;
    expect(hit).toMatchObject({ kind: "assistant", match: "诊断" });
    expect(JSON.stringify(hit)).not.toContain(home);
    const stored = [...inspectIdx.content!.search("诊断")][0]!;
    expect(stored.text.endsWith(" [redacted]")).toBe(true);
    expect(stored.text).not.toContain("sk-");
    expect((await searchContent(rCat, secret)).matches).toEqual([]);
    const { store } = createEstelaCore({ platform: plat, redacts: true, resolve: (id) => rCat.resolve(id) });
    const ev = (await store.view(hit!.traceId)).trace.events[hit!.position]!;
    expect(ev.id).toBe(`@e${hit!.position}`);
    expect((await store.event(hit!.traceId, ev.id)).payload.text).toContain("诊断标记");

    await writeFile(path, before.replace("The suite failed.", "Updated suite succeeded."));
    const updated = await open();
    expect((await searchContent(updated, "suite failed")).matches).toEqual([]);
    expect((await searchContent(updated, "suite succeeded")).matches).toHaveLength(1);
  });
});
