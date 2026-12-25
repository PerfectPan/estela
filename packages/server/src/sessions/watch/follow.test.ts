import type { TraceFollowEvent, TraceRefreshResult, TraceViewAppend, WatchedTarget } from "@rivus/estela-core";
import { createNodePlatform } from "@rivus/agent-kit/node";
import { EventEmitter } from "node:events";
import { appendFile, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { claudeUser, tempBag, userEv } from "../../../test/support/helpers.ts";
import { createEstelaCore } from "../../core/estela-core.ts";
import { createSessionWatcher, type WatchableTraceStore, type WatchFactory } from "./follow.ts";

const bag = tempBag("estela-watch-");
afterEach(async () => {
  vi.useRealTimers();
  await bag.clean();
});

function fakeWatch(failDirs: string[] = []) {
  const fail = new Set(failDirs);
  const listeners = new Map<string, (t: string, f: string | Buffer | null) => void>();
  const closed: string[] = [];
  const watch: WatchFactory = (dir, fn) => {
    if (fail.has(dir)) {
      throw new Error("EMFILE: too many open files");
    }
    const em = new EventEmitter();
    listeners.set(dir, fn);
    return {
      on(e: "error", cb: (err: Error) => void) {
        em.on(e, cb);
        return this;
      },
      close() {
        closed.push(dir);
        listeners.delete(dir);
        em.removeAllListeners();
      }
    };
  };
  const trigger = (dir: string, f: string | null = null) => listeners.get(dir)?.("change", f);
  return { watch, listeners, closed, trigger };
}

const deltaOf = (traceId: string, baseRevision: number, revision: number): TraceViewAppend => ({
  kind: "append",
  traceId,
  baseRevision,
  revision,
  events: [userEv(`e${revision}`, revision, `m${revision}`)],
  session: { id: "s1" },
  agents: [],
  skipped: [],
  sourceFiles: ["/tmp/s1/session.jsonl"],
  view: { fitted: true, maxString: 4096, budgetBytes: 12_000_000, withinBudget: true },
  summary: { turns: revision },
  bytes: 200
});
const resOf = (update: TraceRefreshResult["update"], watchedFiles: string[], readMs = 10): TraceRefreshResult => ({
  update,
  readMs,
  watchedFiles,
  unavailableLanes: []
});
const mkW = (
  target: WatchedTarget,
  refresh: WatchableTraceStore["refresh"],
  opts: Partial<Parameters<typeof createSessionWatcher>[1]> = {}
) => {
  const fw = fakeWatch();
  const store: WatchableTraceStore = { watchedTarget: async () => target, isStale: async () => false, refresh };
  const cfg = {
    watch: fw.watch,
    now: () => Date.now(),
    debounceMs: 50,
    minCooldownMs: 100,
    throttleFactor: 4,
    ...opts
  };
  return { w: bag.own(createSessionWatcher(store, cfg)), fw };
};
const waitFor = async (pred: () => boolean, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (pred()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};

describe("SessionWatcher", () => {
  it("filters siblings/-shm, follows -wal, coalesces with adaptive cooldown, swaps child watches, and recovers from errors", async () => {
    vi.useFakeTimers();
    let [rev, refreshes] = [1, 0];
    const t0 = { key: "k1", targetPath: "/p/s1.sqlite", files: ["/p/s1.sqlite"], unavailableLanes: [], revision: 1 };
    const { w, fw } = mkW(t0, async (id) => {
      refreshes += 1;
      const base = rev++;
      return resOf({ kind: "append", revision: rev, delta: deltaOf(id, base, rev) }, [
        "/p/s1.sqlite",
        "/p/s1/subagents/a.jsonl"
      ]);
    });
    const [hA, hB] = [await w.follow("current"), await w.follow("hash-k1")];
    const [evA, evB]: [TraceFollowEvent[], TraceFollowEvent[]] = [[], []];
    hA.onEvent((e) => evA.push(e));
    hB.onEvent((e) => evB.push(e));
    fw.trigger("/p", "other.sqlite");
    fw.trigger("/p", "s1.sqlite-shm");
    await vi.advanceTimersByTimeAsync(200);
    expect(refreshes).toBe(0);
    fw.trigger("/p", "s1.sqlite-wal");
    await vi.advanceTimersByTimeAsync(60);
    expect(evA[0]?.kind === "append" ? evA[0].delta.traceId : undefined).toBe("current");
    expect(evB[0]?.kind === "append" ? evB[0].delta.traceId : undefined).toBe("hash-k1");
    expect(fw.listeners.has("/p/s1/subagents")).toBe(true);
    hA.release();
    expect(fw.closed).toEqual([]);
    hB.release();
    expect(fw.closed).toEqual(expect.arrayContaining(["/p", "/p/s1/subagents"]));

    const t1 = { key: "k1", targetPath: "/s/s1.jsonl", files: ["/s/s1.jsonl"], unavailableLanes: [], revision: 1 };
    const gate = Promise.withResolvers<void>();
    let n1 = 0;
    const { w: w1, fw: fw1 } = mkW(t1, async (id) => {
      if (++n1 === 1) {
        await gate.promise;
        return resOf({ kind: "append", revision: 2, delta: deltaOf(id, 1, 2) }, ["/s/s1.jsonl"], 200);
      }
      return resOf({ kind: "unchanged", revision: 2 }, ["/s/s1.jsonl"], 20);
    });
    (await w1.follow("t1")).onEvent(() => {});
    fw1.trigger("/s", "s1.jsonl");
    await vi.advanceTimersByTimeAsync(50);
    fw1.trigger("/s", "s1.jsonl");
    gate.resolve();
    await vi.advanceTimersByTimeAsync(750);
    expect(n1).toBe(1);
    await vi.advanceTimersByTimeAsync(60);
    expect(n1).toBe(2);

    let att = 0;
    const { w: w2, fw: fw2 } = mkW(
      t1,
      async () => {
        if (++att === 1) {
          throw new Error("partial line at ~/s1.jsonl:4");
        }
        return resOf({ kind: "unchanged", revision: att === 2 ? 1 : 3 }, ["/s/s1.jsonl"]);
      },
      { minCooldownMs: 50, errorBackoffMs: 400 }
    );
    const ev2: TraceFollowEvent[] = [];
    (await w2.follow("t1")).onEvent((e) => ev2.push(e));
    fw2.trigger("/s", "s1.jsonl");
    await vi.advanceTimersByTimeAsync(60);
    expect(ev2[0]).toMatchObject({ kind: "error", reason: "partial line at ~/s1.jsonl:4" });
    await vi.advanceTimersByTimeAsync(410);
    expect(ev2[1]).toMatchObject({ kind: "watching", revision: 1 });
    fw2.trigger("/s", "s1.jsonl");
    await vi.advanceTimersByTimeAsync(100);
    expect(ev2[2]).toMatchObject({ kind: "reset", revision: 3 });

    let step = 0;
    const files3 = ["/s/proj/p/s.jsonl", "/s/proj/old/s.jsonl"];
    const t3 = { key: "k1", targetPath: "/s/proj/p/s.jsonl", files: files3, unavailableLanes: ["new"], revision: 1 };
    const { w: w3, fw: fw3 } = mkW(
      t3,
      async () => resOf({ kind: "reset", revision: 1 + ++step }, ["/s/proj/p/s.jsonl", "/s/proj/new/s.jsonl"]),
      { debounceMs: 30, minCooldownMs: 30 }
    );
    await w3.follow("t1");
    fw3.trigger("/s/proj", "unrelated");
    await vi.advanceTimersByTimeAsync(60);
    expect(step).toBe(0);
    fw3.trigger("/s/proj", "new");
    await vi.advanceTimersByTimeAsync(60);
    expect(["/s/proj/new", "/s/proj/old", "/s/proj"].map((d) => fw3.listeners.has(d))).toEqual([true, false, false]);
  });

  it("falls back to stat polling on EMFILE, tracks atomic renames, and discovers late dsh child logs", async () => {
    const dir = await bag.dir();
    const file = join(dir, "session.jsonl");
    const line = (uuid: string, content: string) => claudeUser(dir, content, { uuid });
    await writeFile(file, `${line("u1", "first")}\n`, "utf8");
    const core = createEstelaCore({
      platform: createNodePlatform({ home: dir, env: {} }),
      redacts: true,
      resolve: (id) => (id === "s1" ? { key: "s1", target: { agent: "claude", path: file } } : undefined)
    });
    await core.store.view("s1");

    const pollCfg = { watch: fakeWatch([dir]).watch, debounceMs: 20, minCooldownMs: 20, pollIntervalMs: 40 };
    const pollW = bag.own(createSessionWatcher(core.store, pollCfg));
    const pollEvs: TraceFollowEvent[] = [];
    (await pollW.follow("s1")).onEvent((e) => pollEvs.push(e));
    await new Promise((r) => setTimeout(r, 60));
    await appendFile(file, `${line("u2", "second")}\n`, "utf8");
    await waitFor(() => pollEvs.some((e) => e.kind === "append"));
    pollW.close();

    const realCfg = { debounceMs: 30, minCooldownMs: 30, pollIntervalMs: 50 };
    const realW = bag.own(createSessionWatcher(core.store, realCfg));
    const realEvs: TraceFollowEvent[] = [];
    (await realW.follow("s1")).onEvent((e) => realEvs.push(e));
    await new Promise((r) => setTimeout(r, 40));
    const tmp = join(dir, "session.jsonl.tmp");
    await writeFile(tmp, `${line("u1", "rewritten")}\n`, "utf8");
    await rename(tmp, file);
    await waitFor(() => realEvs.some((e) => e.kind === "reset"));
    realW.close();
    await expect(realW.follow("s1")).rejects.toThrow("session watcher is closed");

    const root = await bag.dir("estela-dsh-");
    const [pDir, cDir] = [join(root, "sessions/proj-1/parent-1"), join(root, "sessions/proj-1/child-1")];
    await mkdir(pDir, { recursive: true });
    const [pLog, now] = [join(pDir, "session.v4.jsonl"), Date.now()];
    const sess = (id: string, createdAt: number) => ({
      type: "session",
      version: 4,
      id,
      createdAt,
      cwd: root,
      isSeeded: false
    });
    const msg = (id: string, text: string, time: number) => ({
      type: "user/message",
      seq: 0,
      time,
      surfaceOp: "append",
      data: { role: "user", content: [{ type: "text", text }], source: { kind: "user" }, id }
    });
    const cat = { version: 0, childId: "child-1", childCreatedAt: now + 2, mode: "continuable", label: "worker" };
    const writeJ = (p: string, rows: unknown[]) => writeFile(p, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);
    await writeJ(pLog, [
      sess("parent-1", now),
      msg("u1", "spawn", now + 1),
      { type: "subagent/catalog", seq: 1, time: now + 2, data: cat }
    ]);
    const dshCore = createEstelaCore({
      platform: createNodePlatform({ home: root, env: {} }),
      redacts: true,
      resolve: (id) => (id === "p1" ? { key: "p1", target: { agent: "dsh", path: pLog } } : undefined)
    });
    expect((await dshCore.store.view("p1")).trace.agents.find((a) => a.id === "child-1")?.unavailable).toBe(true);
    const dshW = bag.own(createSessionWatcher(dshCore.store, realCfg));
    const dshEvs: TraceFollowEvent[] = [];
    (await dshW.follow("p1")).onEvent((e) => dshEvs.push(e));
    await new Promise((r) => setTimeout(r, 40));
    await mkdir(cDir, { recursive: true });
    await writeJ(join(cDir, "session.v4.jsonl"), [sess("child-1", now + 10), msg("cu1", "child", now + 11)]);
    await waitFor(() => dshEvs.some((e) => e.kind === "append" || e.kind === "reset"));
    const upd = await dshCore.store.view("p1");
    expect(upd.trace.agents.find((a) => a.id === "child-1")?.unavailable).toBeUndefined();
    expect(upd.trace.events.some((e) => e.agentId === "child-1")).toBe(true);
  });
});
