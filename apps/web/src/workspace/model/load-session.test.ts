import type { EventDetail, ReportTrace, TraceViewResult } from "@rivus/estela-core";
import { createRoot } from "solid-js";
import { describe, expect, it } from "vite-plus/test";
import * as f from "../../../test/support/fixtures.ts";
import { createSessionLoad, NoLogError, reportSession, StaleError, type ConnectionStatus } from "./load-session.ts";

const u = (id: string, text: string) => f.event({ id, seq: 0, ts: 1000, kind: "user", payload: { text } });
const ready = (load: ReturnType<typeof createSessionLoad>) => {
  const s = load.state();
  return s.status === "ready" ? s.session : undefined;
};
const lost = { status: "error", failure: { kind: "lost", reason: "connection lost" } };

describe("createSessionLoad", () => {
  it("handles progress, abort, failure sum types, StaleError reload, failOnEventError, and reportSession", async () => {
    const listeners = new Set<(s: ConnectionStatus) => void>();
    let gate = Promise.withResolvers<void>();
    let [cancelled, status]: [number, ConnectionStatus] = [0, "connected"];
    const make = (err?: unknown) => ({
      ...f.driverOf({
        onStatus: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
        open: async (_id, onProgress, sig) => {
          sig.addEventListener("abort", () => (cancelled += 1));
          onProgress({ bytesRead: 40, totalBytes: 100 });
          if (err !== undefined) {
            throw err;
          }
          await gate.promise;
          return f.fullView(f.baseTrace);
        }
      }),
      get status() {
        return status;
      }
    });

    const { load, dispose } = createRoot((s) => ({ load: createSessionLoad("r", async () => make()), dispose: s }));
    await f.tick();
    expect(load.state()).toEqual({ status: "loading", bytesRead: 40, totalBytes: 100 });
    gate.resolve();
    await f.tick();
    expect(ready(load)?.summary).toEqual({ turns: 1 });
    dispose();
    expect(cancelled).toBe(1);

    const pFail = { kind: "parse", agent: "claude-code", file: "~/s.jsonl", line: 3, reason: "bad" };
    const cases: [unknown, unknown][] = [
      [new Error("claude-code: ~/s.jsonl:3: bad"), pFail],
      [new Error("unknown trace id: f"), { kind: "error", reason: "unknown trace id: f" }],
      [new NoLogError(), { kind: "no-log", reason: "This session has no log on disk yet." }]
    ];
    for (const [err, failure] of cases) {
      const l = createRoot(() => createSessionLoad("r", async () => make(err)));
      await f.tick();
      expect(l.state()).toEqual({ status: "error", failure });
    }

    const beforeDrop = cancelled;
    gate = Promise.withResolvers<void>();
    const dl = createRoot(() => createSessionLoad("r", async () => make()));
    await f.tick();
    status = "disconnected";
    listeners.forEach((fn) => fn("disconnected"));
    gate.reject(new Error("socket closed"));
    await f.tick();
    expect([dl.state(), cancelled - beforeDrop]).toEqual([lost, 1]);

    const cl = createRoot(() => createSessionLoad("r", async () => f.driverOf({ status: "error" })));
    await f.tick();
    expect(cl.state()).toEqual(lost);

    let opens = 0;
    const stale = f.driverOf({
      open: async () => f.fullView(f.baseTrace, `r-${++opens}`, opens, { turns: opens }),
      event: () => f.reject(new StaleError())
    });
    const sl = createRoot(() => createSessionLoad("", async () => stale));
    await f.tick();
    await expect(ready(sl)!.event("e1")).rejects.toBeInstanceOf(StaleError);
    await f.tick();
    expect(ready(sl)?.traceId).toBe("r-2");

    const broken = f.driverOf({ event: () => f.reject("closed") });
    const pl = createRoot(() => createSessionLoad("r-1", async () => broken));
    const el = createRoot(() => createSessionLoad("", async () => broken, { failOnEventError: true }));
    await f.tick();
    await expect(ready(pl)!.event("e1")).rejects.toThrow("closed");
    await expect(ready(el)!.event("e1")).rejects.toThrow("closed");
    expect(pl.state().status).toBe("ready");
    expect(el.state()).toEqual({ status: "error", failure: { kind: "error", reason: "closed" } });

    const inc: EventDetail = { ...u("a", "full"), originalStatus: "available", original: { raw: true } };
    const repTrace = { ...f.baseTrace, events: [u("a", "short"), u("b", "short")] };
    const rep: ReportTrace = { trace: repTrace, summary: {}, events: [inc], total: 2, truncated: true };
    const sess = reportSession(rep);
    expect(await sess.event("a")).toMatchObject({ payload: { text: "full" }, originalStatus: "available" });
    expect(await sess.event("b")).toMatchObject({ payload: { text: "short" }, originalStatus: "not-in-report" });
    await expect(sess.event("c")).rejects.toThrow("unknown event c");
  });

  it("handles stream append/gap/reset/pause-resume and notify NoLog recovery/transient error/old StaleError", async () => {
    const [q1, q2] = [f.followQueue(), f.followQueue()];
    let [follows, views] = [0, 0];
    let release!: (v: TraceViewResult) => void;
    const revs: (number | undefined)[] = [];
    const viewWith = (ids: string[], rev: number, id = "r") =>
      f.fullView({ ...f.baseTrace, events: ids.map((i) => u(i, i)) }, id, rev);
    const streamDriver = f.driverOf({
      open: async () => viewWith(["e1"], 1),
      event: async (_t, id, rev) => (revs.push(rev), { ...u(id, "ok"), originalStatus: "available", original: {} }),
      follow: {
        kind: "stream",
        start: async () => ({ followId: `f-${++follows}`, revision: follows === 1 ? 1 : 6 }),
        subscribe: () => (follows === 1 ? q1.stream() : q2.stream()),
        view: async () => {
          views += 1;
          if (views === 1) {
            return viewWith(["e1", "e4"], 4);
          }
          return views === 2 ? new Promise<TraceViewResult>((r) => (release = r)) : viewWith(["e1", "e5"], 6);
        }
      }
    });

    const s1 = createRoot((d) => ({ load: createSessionLoad("r", async () => streamDriver), d }));
    await f.tick();
    await ready(s1.load)!.event("e1");
    q1.push({ kind: "append", revision: 2, updatedAt: 1, delta: f.appendOf(f.baseTrace, 1, 2, [u("e2", "2")]) });
    await f.tick();
    expect([views, ready(s1.load)?.trace.events.map((e) => e.id)]).toEqual([0, ["e1", "e2"]]);
    q1.push({ kind: "append", revision: 4, updatedAt: 2, delta: f.appendOf(f.baseTrace, 3, 4, [u("e4", "4")]) });
    await f.tick();
    expect(views).toBe(1);
    q1.push({ kind: "reset", revision: 5, updatedAt: 3 });
    await f.tick();
    s1.load.follow.setFollowing(false);
    s1.load.follow.setFollowing(true);
    await f.tick();
    release(viewWith(["e1"], 5));
    await f.tick();
    await f.tick();
    expect([views, ready(s1.load)?.trace.events.map((e) => e.id)]).toEqual([3, ["e1", "e5"]]);
    await ready(s1.load)!.event("e5");
    expect(revs).toEqual([1, 6]);
    s1.d();
    expect(q2.cancels()).toBe(1);

    let notify: (() => void) | undefined;
    let hasLog = false;
    let nextRef: TraceViewResult | Error | undefined;
    let rejectOld!: (e: unknown) => void;
    const open = () => (hasLog ? Promise.resolve(viewWith(["e1"], 1, "s1")) : f.reject(new NoLogError()));
    const notifyDriver = f.driverOf({
      bindRevision: false,
      open,
      event: () => new Promise((_r, rej) => (rejectOld = rej)),
      follow: {
        kind: "notify",
        open,
        subscribe: (fn) => ((notify = fn), () => (notify === fn ? (notify = undefined) : undefined)),
        refresh: () => (nextRef instanceof Error ? f.reject(nextRef) : Promise.resolve(nextRef))
      }
    });
    const s2 = createRoot((d) => ({
      load: createSessionLoad("", async () => notifyDriver, { failOnEventError: true }),
      d
    }));
    await f.tick();
    expect(s2.load.state().status).toBe("error");
    hasLog = true;
    notify?.();
    await f.tick();
    await f.tick();
    const first = ready(s2.load)!;
    expect(first.traceId).toBe("s1");
    nextRef = new Error("sqlite busy");
    notify?.();
    await f.tick();
    expect([s2.load.state().status, s2.load.follow.error()]).toEqual(["ready", "sqlite busy"]);
    const oldRead = first.event("e1");
    nextRef = viewWith(["e1", "e2"], 2, "s2");
    notify?.();
    await f.tick();
    expect([s2.load.follow.error(), ready(s2.load)?.traceId]).toEqual([undefined, "s2"]);
    rejectOld(new StaleError("old"));
    await expect(oldRead).rejects.toBeInstanceOf(StaleError);
    await f.tick();
    expect(ready(s2.load)?.traceId).toBe("s2");
    s2.d();
  });
});
