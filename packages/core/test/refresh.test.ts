import { describe, expect, it } from "vite-plus/test";
import { LoadCancelledError, SnapshotChangedError } from "../src/store/trace-store.ts";
import { applyTraceAppend } from "../src/trace/view-delta.ts";
import { deferred, fixture, HOME, redact, u, zstdOf } from "./support/store-fixture.ts";

describe("TraceStore refresh, viewSince, and snapshot stamps", () => {
  it("emits append deltas, resets on alias shift/long rewrite, preserves cache on error/abort, and pins withEvents", async () => {
    const f = fixture();
    f.log("a", [u("u1", "first")]);
    let fail = false;
    let abortGate: ReturnType<typeof deferred> | undefined;
    const { store } = f.store({
      redact,
      load: async (s, opts) => {
        if (abortGate) {
          await abortGate.promise;
          opts.signal.throwIfAborted();
        }
        if (fail) {
          throw new Error(`parse error in ${HOME}/secret.jsonl:2`);
        }
        return { trace: f.parse(s.target.path), canonical: false };
      }
    });

    const init = await store.view("a");
    expect(await store.refresh("a")).toMatchObject({ update: { kind: "unchanged", revision: 1 } });
    f.log("a", [u("u1", "first"), u("u2", `second at ${HOME}/repo`)]);
    expect(await store.isStale("a")).toBe(true);
    const ref = await store.refresh("a");
    expect(ref.update.kind === "append" && ref.update.delta.events[0]!.payload).toEqual({ text: "second at ~/repo" });
    const full = await store.view("a");
    expect(ref.update.kind === "append" && applyTraceAppend(init, ref.update.delta)).toEqual(full);

    fail = true;
    await expect(store.refresh("a")).rejects.toThrow("parse error in ~/secret.jsonl:2");
    expect(await store.view("a")).toEqual(full);
    fail = false;

    abortGate = deferred();
    const ctrl = new AbortController();
    const p = store.refresh("a", ctrl.signal);
    ctrl.abort();
    abortGate.resolve();
    await expect(p).rejects.toBeInstanceOf(LoadCancelledError);
    abortGate = undefined;

    const pre = "p".repeat(4200);
    f.log("b", [u("u1", `${pre}AAA`)]);
    const b0 = await store.view("b");
    f.log("b", [u("u1", `${pre}BBB`)]);
    const rev2 = b0.revision! + 1;
    expect((await store.refresh("b")).update).toEqual({ kind: "reset", revision: rev2 });
    expect((await store.event("b", "u1", { revision: rev2 })).payload).toEqual({ text: `${pre}BBB` });
    await expect(store.event("b", "u1", { revision: b0.revision })).rejects.toBeInstanceOf(SnapshotChangedError);

    const unsafe = `${HOME}/event`;
    f.log("c", [u(unsafe, "one")]);
    expect((await store.view("c")).trace.events[0]!.id).toBe("@e0");
    f.log("c", [u(unsafe, "one"), u(unsafe, "dup")]);
    expect((await store.refresh("c")).update.kind).toBe("reset");
    expect((await store.view("c")).trace.events[0]!.id).toBe("@e1");

    let [aborted, calls] = [false, 0];
    const zGate = deferred();
    const zStore = f.store({
      load: async (_s, opts) => {
        if (++calls === 3) {
          opts.signal.addEventListener("abort", () => {
            aborted = true;
          });
          await zGate.promise;
        }
        return { trace: zstdOf(f.parse("/logs/a.jsonl")), canonical: false };
      }
    }).store;
    await zStore.view("a");
    const started = deferred();
    const done = zStore.withEvents("a", async (l) => {
      started.resolve();
      await new Promise((r) => setTimeout(r, 10));
      return l.read(["u1"]);
    });
    await started.promise;
    f.log("a", [u("u1", "first"), u("u2", `second at ${HOME}/repo`), u("u3", "3")]);
    expect((await zStore.refresh("a")).update.kind).toBe("append");
    expect(aborted).toBe(false);
    zGate.resolve();
    expect(await done).toMatchObject([{ originalStatus: "available", original: { id: "u1" } }]);
    expect(aborted).toBe(true);
    expect(await zStore.watchedTarget("a")).toMatchObject({ key: "a", revision: 2 });
  });

  it("prevents stale post-eviction refresh, computes monotonic viewSince deltas, and enforces expect stamps", async () => {
    const f = fixture();
    for (const n of ["a", "b", "c", "d"]) {
      f.log(n, [u("u1", n)]);
    }
    const slow = deferred();
    let aLoads = 0;
    const race = f.store({
      load: async (s) => {
        if (s.key === "a" && ++aLoads === 2) {
          const stale = f.parse(s.target.path);
          await slow.promise;
          return { trace: stale, canonical: false };
        }
        return { trace: f.parse(s.target.path), canonical: false };
      }
    }).store;
    await race.view("a");
    f.log("a", [u("u1", "1"), u("u2", "2")]);
    const refreshing = race.refresh("a");
    await Promise.all([race.view("b"), race.view("c"), race.view("d")]);
    f.log("a", [u("u1", "1"), u("u2", "2"), u("u3", "3")]);
    const newer = await race.view("a");
    slow.resolve();
    await refreshing;
    expect((await race.view("a")).trace.events).toHaveLength(3);
    expect((await race.view("a")).revision).toBeGreaterThanOrEqual(newer.revision!);

    f.log("s", [u("u1", "one")]);
    const vs = f.store({ redact, resolve: (id) => ({ key: id, target: { path: "/logs/s.jsonl" } }) }).store;
    const v1 = await vs.view("A");
    expect(await vs.viewSince("A2", "A")).toMatchObject({ kind: "append", traceId: "A2", events: [], revision: 2 });
    f.log("s", [u("u1", "one"), u("u2", "two")]);
    const d1 = await vs.viewSince("B", "A");
    expect(d1.kind === "append" && applyTraceAppend(v1, d1).trace.events.map((e) => e.id)).toEqual(["u1", "u2"]);
    f.log("s", [u("u1", "rewritten"), u("u2", "two")]);
    expect(await vs.viewSince("D", "B")).toMatchObject({ kind: "full", traceId: "D" });
    expect((await vs.viewSince("D", "missing-stamp")).kind).toBe("full");

    f.write("/logs/db.sqlite", [u("u1", "one")]);
    f.write("/logs/canon.json", [u("c1", "v1")]);
    const stale = f.store({
      resolve: (id) => ({ key: id, target: { path: id === "canon" ? "/logs/canon.json" : "/logs/db.sqlite" } }),
      load: async (s) => ({ trace: f.parse(s.target.path), canonical: s.key === "canon" })
    }).store;
    await stale.view("db");
    f.write("/logs/db.sqlite-wal", [u("w")]);
    expect(await stale.isStale("db")).toBe(true);
    await stale.view("canon");
    f.write("/logs/canon.json", [u("c1", "v1-longer")]);
    expect(await stale.isStale("canon")).toBe(true);

    const secret = "/private/dir/secret-session.jsonl";
    f.write(secret, [u("u1", "init")]);
    const initStamp = await f.stamp(secret);
    const [started, gate] = [deferred(), deferred()];
    const stamped = f.store({
      resolve: (id) => ({ key: id, target: { path: secret }, expect: { primary: initStamp } }),
      load: async (s) => {
        started.resolve();
        await gate.promise;
        return { trace: f.parse(s.target.path), canonical: false };
      }
    }).store;
    const w1 = stamped.view("t1");
    await started.promise;
    const w2 = stamped.event("t1", "u1");
    f.write(secret, [u("u1", "rewritten")]);
    gate.resolve();
    const err: unknown = await w1.catch((r: unknown) => r);
    expect(err).toBeInstanceOf(SnapshotChangedError);
    expect(err instanceof Error ? err.message : "").not.toContain("secret-session.jsonl");
    await expect(w2).rejects.toBeInstanceOf(SnapshotChangedError);
    expect(stamped.cachedKeys()).toEqual([]);

    f.log("parent", [u("p1")]);
    f.log("child", [u("c1", "v1")]);
    const [pStamp, cStamp] = [await f.stamp("/logs/parent.jsonl"), await f.stamp("/logs/child.jsonl")];
    f.log("child", [u("c1", "v2-changed")]);
    const comp = f.store({
      resolve: () => ({
        key: "comp",
        target: { path: "/logs/parent.jsonl" },
        expect: { primary: pStamp, files: [{ path: "/logs/child.jsonl", state: "present", stamp: cStamp }] }
      })
    }).store;
    await expect(comp.view("comp")).rejects.toBeInstanceOf(SnapshotChangedError);

    f.log("ca", [u("u1", "initial")]);
    const caStamp = await f.stamp("/logs/ca.jsonl");
    const [st1, st2In, st2] = [deferred(), deferred(), deferred()];
    let [stats, loads] = [0, 0];
    const stat = async (t: string) => {
      const n = ++stats;
      if (n === 1) {
        await st1.promise;
      } else if (n === 2) {
        st2In.resolve();
        await st2.promise;
      }
      return f.fs.stat(t);
    };
    const caStore = f.store({
      fs: { ...f.fs, stat },
      resolve: () => ({ key: "ca", target: { path: "/logs/ca.jsonl" }, expect: { primary: caStamp } }),
      load: async (s) => {
        loads += 1;
        return { trace: f.parse(s.target.path), canonical: false };
      }
    }).store;
    const [r1, r2] = [caStore.event("ca", "u1"), caStore.event("ca", "u1")];
    await st2In.promise;
    st1.resolve();
    expect((await r1).payload).toEqual({ text: "initial" });
    f.log("ca", [u("u1", "initial"), u("u2", "appended")]);
    st2.resolve();
    expect((await r2).payload).toEqual({ text: "initial" });
    expect(loads).toBe(1);
  });
});
