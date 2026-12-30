import type { SessionAdapter } from "@rivus/agent-kit/sessions";
import type { SessionsSignal } from "@rivus/estela-core";
import { err, ok } from "@rivus/agent-kit/catalog";
import { createNodePlatform } from "@rivus/agent-kit/node";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { claudeUser, fixturePath, makeAdapter, reqEv, tempBag, txOf, userEv } from "../../test/support/helpers.ts";
import type { IndexHead, SessionIndex, StoredSummary } from "../index/index.ts";
import type { ShellPlatform } from "../sessions/load.ts";
import { homeRedaction } from "../sessions/redaction.ts";
import { SessionCatalog } from "./session-catalog.ts";
import { SummaryQueue } from "./summary-queue.ts";

const bag = tempBag("cat-");
afterEach(async () => {
  vi.useRealTimers();
  await bag.clean();
});

const ioErr = (msg: string, code: string) => Object.assign(new Error(msg), { code });
const tx = (agent: string, id: string, text = "p") =>
  txOf(agent, id, [userEv("u", 0, text), reqEv("r", 1, { usage: { inputTokens: 12, outputTokens: 3 } })]);
const ad = (agent: string, roots: string[], discover: SessionAdapter["discover"], load?: SessionAdapter["load"]) =>
  makeAdapter(agent, roots, discover, load ?? (async (_p, ref) => ok(tx(agent, ref.path))));
const failStat = (home: string, fail: (p: string) => Promise<Error> | Error | undefined): ShellPlatform => {
  const real = createNodePlatform({ home, env: {} });
  const stat: ShellPlatform["fs"]["stat"] = async (p, o) => {
    const e = await fail(p);
    if (e) {
      throw e;
    }
    return real.fs.stat(p, o);
  };
  return { ...real, fs: { ...real.fs, stat } };
};
const until = async (fn: () => boolean) => {
  for (const end = Date.now() + 10_000; !fn() && Date.now() < end;) {
    await new Promise<void>((r) => setImmediate(r));
  }
  expect(fn()).toBe(true);
};
const settle = async () => {
  for (let i = 0; i < 30; i++) {
    await new Promise<void>((r) => setImmediate(r));
  }
};

describe("SummaryQueue and SessionCatalog", () => {
  it("orders SummaryQueue newest-first, honors prioritize, isolates heavy jobs, and stops cleanly", async () => {
    type Job = { id: string; rank: number; heavy?: boolean };
    const tick = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms));
    const j = (id: string, rank: number, heavy?: boolean): Job => ({ id, rank, heavy });
    const mkQ = (concurrency: number, run: (job: Job) => Promise<void>, heavy = (_job: Job) => false) =>
      new SummaryQueue<Job>({ concurrency, key: (x) => x.id, rank: (x) => x.rank, heavy, run });

    const started: string[] = [];
    let [active, max] = [0, 0];
    const q1 = mkQ(2, async (x) => {
      started.push(x.id);
      max = Math.max(max, ++active);
      await tick();
      active -= 1;
    });
    q1.add([j("a", 1), j("b", 3), j("c", 2), j("d", 0), j("e", 5)]);
    q1.prioritize(["d"]);
    await q1.whenIdle();
    expect(max).toBe(2);
    expect(started.slice(0, 3)).toEqual(["e", "b", "d"]);

    const overlap: string[] = [];
    const runSet = new Set<string>();
    const q2 = mkQ(
      4,
      async (x) => {
        runSet.add(x.id);
        if (runSet.size > 1 && runSet.has("big")) {
          overlap.push("x");
        }
        await tick();
        runSet.delete(x.id);
      },
      (x) => x.heavy === true
    );
    q2.add([j("x", 4), j("big", 3, true), j("y", 2)]);
    await q2.whenIdle();
    expect(overlap).toEqual([]);

    const ran: string[] = [];
    const g = Promise.withResolvers<void>();
    const q3 = mkQ(1, async (x) => {
      ran.push(x.id);
      await g.promise;
    });
    q3.add([j("a", 1), j("b", 2)]);
    const idle = q3.whenIdle().then(() => "idle");
    q3.stop();
    q3.add([j("c", 3)]);
    g.resolve();
    expect(await Promise.race([idle, tick(200).then(() => "pending")])).toBe("idle");
    expect(ran).toEqual(["b"]);
  });

  it("summarizes newest-first (<=4), handles redactors/announcements/Windows cwd, and reports unreadable roots", async () => {
    const home = await bag.dir();
    const root = join(home, "s");
    await mkdir(root);
    for (let n = 1; n <= 6; n++) {
      await writeFile(join(root, `${n}.jsonl`), "x");
    }
    let [active, max] = [0, 0];
    const order: number[] = [];
    const fake = ad(
      "fake",
      [root],
      async function* () {
        for (let n = 1; n <= 6; n++) {
          const ref = { agent: "fake", path: join(root, `${n}.jsonl`) };
          yield { ref, title: `S${n}`, lastActiveAt: n * 1000, sizeBytes: 1, firstPrompt: `p${n}` };
        }
      },
      async (_p, ref) => {
        max = Math.max(max, ++active);
        const n = Number(ref.path.match(/(\d+)\.jsonl$/)?.[1]);
        order.push(n);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return n === 1
          ? err({ _tag: "UnknownFormatGeneration", agent: "fake", file: ref.path, line: 3 })
          : ok(tx("fake", ref.path, `p${n}`));
      }
    );
    const [sigA, sigB]: [SessionsSignal[], SessionsSignal[]] = [[], []];
    const plat = createNodePlatform({ home, env: {} });
    const cat = bag.own(
      new SessionCatalog({ adapters: { fake }, platform: plat, noIndex: true, announce: (s) => sigA.push(s) })
    );
    await cat.whenIdle();
    expect(existsSync(join(home, ".cache/rivus-estela/index.sqlite"))).toBe(false);
    expect(max).toBeLessThanOrEqual(4);
    expect(order.slice(0, 4).toSorted((a, b) => b - a)).toEqual([6, 5, 4, 3]);
    const all = await cat.listSessions();
    expect(all.rows.every((r) => /^[0-9a-f]{24}$/.test(r.traceId))).toBe(true);
    expect(all.rows.find((r) => r.title === "S1")).toMatchObject({ state: "failed", error: { line: 3 } });
    expect(
      (await cat.listSessions({}, (t) => `[${t.length}]`)).rows.find((r) => r.firstPrompt === "[2]")
    ).toBeDefined();

    const otherPlat = createNodePlatform({ home: await bag.dir(), env: {} });
    const other = bag.own(new SessionCatalog({ platform: otherPlat, noIndex: true, announce: (s) => sigB.push(s) }));
    const countA = sigA.length;
    await other.whenIdle();
    expect(sigA).toHaveLength(countA);
    expect(sigB.length).toBeGreaterThan(0);
    const codex = (await other.listSessions()).agents.find((a) => a.id === "codex");
    expect(codex).toMatchObject({ count: 0, checked: "~/.codex/sessions, ~/.codex/archived_sessions" });

    await mkdir(join(home, ".claude/projects/win"), { recursive: true });
    await writeFile(join(home, ".claude/projects/win/s.jsonl"), `${claudeUser("C:/Work/App", "hi win")}\n`);
    const winCat = bag.own(new SessionCatalog({ platform: { ...plat, os: "win32" }, noIndex: true }));
    expect((await winCat.listSessions({ cwd: "C:\\Work\\App" })).rows.map((r) => r.title)).toEqual(["hi win"]);
    expect((await winCat.listSessions({ cwd: "c:/work/app" })).rows.map((r) => r.title)).toEqual(["hi win"]);

    const unreadable = join(home, ".claude/locked");
    await mkdir(unreadable, { recursive: true });
    const [f1, gate, eio] = [join(root, "1.jsonl"), Promise.withResolvers<void>(), ioErr("EIO", "EIO")];
    let failed = false;
    const one = (agent: string): SessionAdapter["discover"] =>
      async function* () {
        yield { ref: { agent, path: f1 }, lastActiveAt: 1000, sizeBytes: 1 };
      };
    const statFail = failStat(home, (p) =>
      p === unreadable
        ? gate.promise.then(() => ioErr("EACCES", "EACCES"))
        : p === f1
          ? ((failed = true), eio)
          : undefined
    );
    const c1 = bag.own(
      new SessionCatalog({
        noIndex: true,
        platform: statFail,
        adapters: {
          claude: ad("claude-code", [unreadable, unreadable], async function* () {}),
          other: ad("other", [root], one("other"))
        }
      })
    );
    const caught = c1.start().catch((e) => e);
    await until(() => failed);
    await new Promise((r) => setImmediate(r));
    gate.resolve();
    expect(await caught).toBe(eio);
    expect(c1.unreadableRoots.map((r) => r.path)).toEqual([homeRedaction(home).text(unreadable)]);

    const idxAd = { fake: ad("fake", [root], one("fake")) };
    const seed = new SessionCatalog({ adapters: idxAd, platform: plat });
    await seed.listSessions();
    seed.close();
    const failP = failStat(home, (p) => (p === f1 ? ioErr(`EACCES: ${f1}`, "EACCES") : undefined));
    const failCat = bag.own(new SessionCatalog({ adapters: idxAd, platform: failP }));
    await failCat.start();
    expect(failCat.startedFromIndex).toBe(true);
    await expect(failCat.discovered()).rejects.toThrow(`EACCES: ${f1}`);

    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const h = await bag.dir();
      const locked = join(h, ".claude/projects");
      await mkdir(locked, { recursive: true });
      await cp(fixturePath("grok", "plain"), join(h, ".grok/sessions/plain"), { recursive: true });
      await chmod(locked, 0o000);
      try {
        const ch = bag.own(new SessionCatalog({ platform: createNodePlatform({ home: h, env: {} }), noIndex: true }));
        await ch.start();
        expect((await ch.listSessions()).rows.filter((r) => r.agent === "grok")).toHaveLength(1);
        expect(ch.unreadableRoots[0]).toMatchObject({ path: "~/.claude/projects", code: "EACCES" });
        expect(JSON.stringify(ch.unreadableRoots)).not.toContain(h);
      } finally {
        await chmod(locked, 0o700);
      }
    }
  });

  it("drops queued/post-close summaries and discovers on close() with zero dangling timers", async () => {
    const makeCloseCat = async (n: number, opts: { listing?: Promise<void>; loading?: Promise<void> } = {}) => {
      const h = await bag.dir();
      const r = join(h, "s");
      await mkdir(r);
      for (let i = 1; i <= n; i++) {
        await writeFile(join(r, `${i}.jsonl`), "x");
      }
      const [loads, calls] = [[] as string[], [] as string[]];
      const [heads, sums] = [new Map<string, IndexHead>(), new Map<string, StoredSummary>()];
      const rec = (k: string, fn: () => void) => {
        calls.push(k);
        fn();
      };
      const index: SessionIndex = {
        file: "",
        content: undefined,
        search: () => undefined,
        rows: () =>
          [...heads.values()].map((x) => (sums.has(x.traceId) ? { ...x, summary: sums.get(x.traceId) } : { ...x })),
        remove: (ids) => rec("remove", () => ids.forEach((id) => heads.delete(id))),
        get: (id, sz, mt) => (heads.get(id)?.size === sz && heads.get(id)?.mtimeMs === mt ? sums.get(id) : undefined),
        putHeads: (rows) => rec("putHeads", () => rows.forEach((x) => heads.set(x.traceId, x))),
        putSummaries: (rows) => rec("putSummaries", () => rows.forEach((x) => sums.set(x.traceId, x.summary))),
        close: () => calls.push("close")
      };
      const fake = ad(
        "fake",
        [r],
        async function* () {
          await opts.listing;
          for (const name of (await readdir(r)).toSorted()) {
            yield { ref: { agent: "fake", path: join(r, name) }, title: name, lastActiveAt: 1000, sizeBytes: 1 };
          }
        },
        async (_p, ref) => {
          loads.push(ref.path);
          await opts.loading;
          return ok(tx("fake", ref.path, "run"));
        }
      );
      const p = createNodePlatform({ home: h, env: {} });
      return { cat: bag.own(new SessionCatalog({ platform: p, index, adapters: { fake } })), calls, loads };
    };

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const g1 = Promise.withResolvers<void>();
    const cl1 = await makeCloseCat(6, { loading: g1.promise });
    const idle = cl1.cat.whenIdle();
    await until(() => cl1.loads.length === 4);
    const b1 = cl1.calls.length;
    cl1.cat.close();
    await idle;
    g1.resolve();
    await settle();
    await vi.advanceTimersByTimeAsync(1000);
    expect(cl1.loads).toHaveLength(4);
    expect(cl1.calls.slice(b1)).toEqual(["close"]);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();

    const g3 = Promise.withResolvers<void>();
    const cl3 = await makeCloseCat(1, { listing: g3.promise });
    const p3 = cl3.cat.start();
    cl3.cat.close();
    const b3 = cl3.calls.length;
    g3.resolve();
    await p3;
    await settle();
    expect(cl3.calls.slice(b3)).toEqual([]);
    expect(cl3.loads).toEqual([]);
  });

  it("backfills missing firstPrompt and title from summarized prompts and persists them across rediscovery", async () => {
    const home = await bag.dir();
    const root = join(home, "s");
    await mkdir(root);
    const file = join(root, "s1.jsonl");
    await writeFile(file, "x");
    const longPrompt = `First line\n  second line ${"x".repeat(150)}`;
    const plat = createNodePlatform({ home, env: {} });
    const fake = ad(
      "fake",
      [root],
      async function* () {
        yield { ref: { agent: "fake", path: file }, lastActiveAt: 1000, sizeBytes: 1 };
      },
      async (_p, ref) => ok(tx("fake", ref.path, longPrompt))
    );
    const first = bag.own(new SessionCatalog({ adapters: { fake }, platform: plat }));
    await first.whenIdle();
    const row = (await first.listSessions()).rows[0]!;
    expect(row.firstPrompt).toBe(longPrompt);
    expect(row.title).toBe(`First line second line ${"x".repeat(97)}`);
    expect(row.title?.length).toBe(120);
    first.close();

    const second = bag.own(new SessionCatalog({ adapters: { fake }, platform: plat }));
    await second.discovered();
    const reloaded = (await second.listSessions()).rows[0]!;
    expect(reloaded.firstPrompt).toBe(longPrompt);
    expect(reloaded.title).toBe(row.title);
  });
});
