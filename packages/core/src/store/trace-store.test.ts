import type { EventOf, Trace } from "@rivus/estela-kernel";
import type { LoadProgress } from "./trace-store.ts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  deferred,
  evOf,
  fixture,
  HOME,
  openUncached,
  redact,
  recordOf,
  traceOf,
  u,
  zstdOf
} from "../../test/support/store-fixture.ts";
import { LoadCancelledError } from "./trace-store.ts";

const enc = new TextEncoder();
const asErr = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

describe("TraceStore", () => {
  it("reads originals from source pointers, redacts/caps views, keeps 3-item LRU, and checks live file edits", async () => {
    const f = fixture();
    const first = u("u1", `${HOME} ${"x".repeat(300)}`, { uuid: "one" });
    const second = { id: "r1", kind: "request", text: "AAAA", uuid: "two" };
    const body = `${JSON.stringify(first)}\n${JSON.stringify(second)}\n`;
    f.put("/logs/a.jsonl", body);

    const { store } = f.store({ redact, maxString: 256 });
    const view = await store.view("a");
    expect(view.trace.events.every((e) => !("original" in e))).toBe(true);
    expect(view.trace.events[0]!.payload).toEqual({ text: `~ ${"x".repeat(254)}`, $truncated: [["text"]] });
    expect((await store.event("a", "u1")).payload.text).toBe(`~ ${"x".repeat(300)}`);

    f.files.set("/logs/a.jsonl", enc.encode(body.replace("AAAA", "BBBB")));
    const req = await store.event("a", "r1");
    expect(req).toMatchObject({ payload: { text: "AAAA" }, originalStatus: "available", original: { text: "BBBB" } });
    const off = enc.encode(`${body.split("\n")[0]}\n`).byteLength;
    expect(f.reads.at(-1)).toEqual({ file: "/logs/a.jsonl", start: off, end: off + req.source.length });
    await expect(store.event("a", "nope")).rejects.toThrow("no event nope");
    await expect(store.view("missing")).rejects.toThrow("unknown trace id: missing");

    const unavail = (re: RegExp) => ({ originalStatus: "unavailable", reason: expect.stringMatching(re) });
    f.put("/logs/a.jsonl", `${body}${JSON.stringify(u("x"))}\n`);
    expect(await store.event("a", "r1")).toMatchObject({ originalStatus: "available", original: second });
    f.put("/logs/a.jsonl", body.replace('"uuid":"two"', '"uuid":"TWO"'));
    expect(await store.event("a", "r1")).toMatchObject(unavail(/different record/));
    f.put("/logs/a.jsonl", `${JSON.stringify(first)}\n`);
    expect(await store.event("a", "r1")).toMatchObject(unavail(/shrank/));

    for (const n of ["b", "c", "d"]) {
      f.log(n, [u("u1")]);
    }
    const lru = f.store();
    const seedA = { key: "a", target: { path: "/logs/a.jsonl" } };
    await lru.store.seed(seedA, { trace: f.parse("/logs/a.jsonl"), canonical: false });
    expect(lru.loads).toEqual([]);
    await lru.store.view("b");
    await lru.store.view("c");
    await lru.store.view("a");
    expect(lru.store.cachedKeys()).toEqual(["b", "c", "a"]);
    await lru.store.view("d");
    expect(lru.store.cachedKeys()).toEqual(["c", "a", "d"]);
    await lru.store.event("b", "u1");
    expect(lru.store.cachedKeys()).toEqual(["a", "d", "b"]);
  });

  it("shares in-flight loads, refcounts releases, aborts superseded opens, and handles slow-stat/settle races", async () => {
    const f = fixture();
    f.log("a", [u("u1")]);
    f.log("b", [u("u1")]);
    const size = f.files.get("/logs/a.jsonl")!.byteLength;
    const { store, loads, signals, gates } = f.store();
    const browser = {};

    gates.set("a", deferred());
    const [h1, h2] = [await openUncached(store, "a", browser), await openUncached(store, "a", browser)];
    const seen: LoadProgress[] = [];
    h1.onProgress((p) => seen.push(p));
    const viewP = store.view("a");
    expect(h1.progress()).toEqual({ bytesRead: 10, totalBytes: size });
    gates.get("a")!.resolve();
    await Promise.all([viewP, h2.done]);
    expect(loads).toEqual(["a"]);
    expect(seen.at(-1)).toEqual({ bytesRead: size, totalBytes: size });
    expect((await store.open("a", {})).cached).toBe(true);

    gates.set("b", deferred());
    const [one, two] = await Promise.all([openUncached(store, "b", {}), openUncached(store, "b", {})]);
    one.release();
    one.release();
    expect(signals.get("b")!.aborted).toBe(false);
    two.release();
    expect(signals.get("b")!.aborted).toBe(true);
    await expect(two.done).rejects.toBeInstanceOf(LoadCancelledError);

    const s1 = f.store();
    s1.gates.set("a", deferred());
    const first = await openUncached(s1.store, "a", browser);
    const waiting = s1.store.view("a", browser);
    await s1.store.open("b", browser);
    expect(s1.signals.get("a")!.aborted).toBe(true);
    await expect(waiting).rejects.toBeInstanceOf(LoadCancelledError);
    await expect(first.done).rejects.toBeInstanceOf(LoadCancelledError);

    const s2 = f.store();
    s2.gates.set("a", deferred());
    await s2.store.open("a", browser);
    const mcp = s2.store.reconstruct("a", "u1");
    await new Promise((r) => setTimeout(r, 0));
    await s2.store.open("b", browser);
    expect(s2.signals.get("a")!.aborted).toBe(false);
    s2.gates.get("a")!.resolve();
    await expect(mcp).resolves.toMatchObject({ visibleIds: ["u1"] });

    const slow = deferred();
    let slowDone = false;
    const s3 = f.store({
      fs: {
        ...f.fs,
        stat: async (p) => {
          if (p === "/logs/a.jsonl" && !slowDone) {
            await slow.promise;
          }
          return f.fs.stat(p);
        }
      }
    });
    s3.gates.set("b", deferred());
    const openA = s3.store.open("a", browser);
    const openB = await openUncached(s3.store, "b", browser);
    slowDone = true;
    slow.resolve();
    await expect(openA).rejects.toThrow("load of a was cancelled");
    s3.gates.get("b")!.resolve();
    await openB.done;
    expect(s3.store.cachedKeys()).toEqual(["b"]);

    const [g1s, g1e, g2s, g2e] = [deferred(), deferred(), deferred(), deferred()];
    let count = 0;
    const s4 = f.store({
      load: async (s) => {
        const n = ++count;
        if (n === 1) {
          g1s.resolve();
          await g1e.promise;
        } else if (n === 2) {
          g2s.resolve();
          await g2e.promise;
        }
        return { trace: f.parse(s.target.path), canonical: false };
      }
    }).store;
    const ha = await openUncached(s4, "a");
    await g1s.promise;
    ha.release();
    const viewB = s4.view("a");
    await g2s.promise;
    g1e.resolve();
    await expect(ha.done).rejects.toBeInstanceOf(LoadCancelledError);
    const viewC = s4.view("a");
    g2e.resolve();
    await Promise.all([viewB, viewC]);
    expect(count).toBe(2);
  });

  it("reloads canonical/zstd logs, redacts load errors, logs floor-over-budget once, and aliases ids once", async () => {
    const f = fixture();
    const recs = [0, 1, 2, 3].map((i) => u(`e${i}`, `t${i}`, { data: { c: `v${i}` } }));
    f.log("a", recs);

    let canonLoads = 0;
    const canon = f.store({
      load: async (s) => {
        canonLoads += 1;
        const t = f.parse(s.target.path);
        t.events[0]!.source = { file: "other.json", offset: 0, length: 2, line: 1 };
        return { trace: t, canonical: true };
      }
    }).store;
    await Promise.all([canon.event("a", "e0"), canon.event("a", "e0")]);
    expect(canonLoads).toBe(2);
    const cBatch = await canon.withEvents("a", async (l) => [
      ...(await l.read(["e0", "e1"])),
      ...(await l.read(["e2"]))
    ]);
    const cIds = cBatch.map((e) => recordOf(e.originalStatus === "available" ? e.original : undefined).id);
    expect(cIds).toEqual(["e0", "e1", "e2"]);
    expect(canonLoads).toBe(3);

    let [zLoads, zReads, failZ] = [0, 0, false];
    const zStore = f.store({
      load: async () => {
        if (++zLoads > 1 && failZ) {
          throw new Error("reload failed");
        }
        return { trace: zstdOf(f.parse("/logs/a.jsonl")), canonical: false };
      },
      readOriginal: async () => {
        zReads += 1;
        return u("e0", "t0", { data: { c: "v0" } });
      }
    }).store;
    await zStore.view("a");
    expect(await zStore.withEvents("a", async () => 42)).toBe(42);
    expect(zLoads).toBe(1);
    await zStore.withEvents("a", async (l) => [...(await l.read(["e0", "e1"])), ...(await l.read(["e2"]))]);
    expect([zLoads, zReads]).toEqual([2, 0]);
    await zStore.event("a", "e0");
    expect(zReads).toBe(1);
    const txt = new TextDecoder().decode(f.files.get("/logs/a.jsonl")!).replace('"c":"v1"', '"c":"X1"');
    f.files.set("/logs/a.jsonl", enc.encode(txt));
    const zDiff = await zStore.withEvents("a", (l) => l.read(["e1"]));
    expect(zDiff[0]).toMatchObject({
      originalStatus: "unavailable",
      reason: expect.stringContaining("different record")
    });
    failZ = true;
    const zOk = await zStore.withEvents("a", (l) => l.read(["e0"]));
    expect(zOk[0]).toMatchObject({ originalStatus: "available", original: { id: "e0" } });
    expect(zReads).toBe(2);

    const errStore = f.store({
      redact,
      resolve: (id) => ({ key: id, target: { path: `${HOME}/logs/${id}.jsonl` } }),
      load: async () => {
        throw new Error(`codex: ${HOME}/logs/a.jsonl:3: invalid JSON`);
      }
    }).store;
    const loadErr = await errStore.view("a").then(() => undefined, asErr);
    expect(loadErr?.message).toBe("codex: ~/logs/a.jsonl:3: invalid JSON");

    const bigEvs = Array.from({ length: 60_000 }, (_, i) => evOf(`e${i}`, i, "y".repeat(200), "/logs/big.jsonl"));
    const logs: string[] = [];
    const bigStore = f.store({
      fs: {
        async *read() {
          yield new Uint8Array();
        },
        stat: async () => ({ kind: "file", size: 1, mtimeMs: 0 })
      },
      load: async () => ({ trace: traceOf(bigEvs, { session: { id: "big" }, agents: [] }), canonical: false }),
      log: (m) => logs.push(m)
    }).store;
    const bigView = await bigStore.view("big");
    await bigStore.view("big");
    expect(bigView.trace.view).toMatchObject({ fitted: true, maxString: 256, withinBudget: false });
    expect(logs).toHaveLength(1);

    const [lane, child] = [`${HOME}/agents/sub`, `${HOME}/ids/child`];
    f.log("id", [u("spawn", "s"), u(child, "found"), u("note", "k"), u("summary", "sum"), u("end", "a")]);
    const parseIds = (file: string): Trace => {
      const t = f.parse(file);
      const [spawn, found, note, summary, end] = t.events as EventOf<"user">[];
      return {
        ...t,
        agents: [{ id: "main" }, { id: lane, parentId: "main" }, { id: "orphan", parentId: "@l7" }],
        events: [
          spawn!,
          { ...found!, agentId: lane, parentId: "spawn" },
          { ...note!, parentId: `${HOME}/r/gone`, shadowedBy: "summary" },
          { ...summary!, kind: "compaction", payload: { summaryEventId: child } },
          { ...end!, parentId: "@e9" }
        ]
      };
    };
    const idStore = f.store({ parse: parseIds, redact }).store;
    const { trace } = await idStore.view("id");
    expect(trace.agents).toEqual([{ id: "main" }, { id: "@l1", parentId: "main" }, { id: "orphan", parentId: "@l?" }]);
    expect([trace.events[3]!.payload, trace.events[4]!.parentId]).toEqual([{ summaryEventId: "@e1" }, "@e?"]);
    const ev = await idStore.event("id", "@e1");
    expect(ev).toMatchObject({
      id: "@e1",
      agentId: "@l1",
      originalStatus: "available",
      original: { id: "~/ids/child" }
    });
    expect([(await idStore.event("id", child)).id, (await idStore.withTrace("id", (t) => t.events))[1]!.id]).toEqual([
      "@e1",
      child
    ]);
    expect(await idStore.reconstruct("id", "end")).toMatchObject({ removedIds: ["note"] });
    const loaded = parseIds("/logs/id.jsonl");
    const spy = vi.spyOn(loaded.events, "map");
    expect(idStore.fromLoaded(loaded, [child, "spawn"])[0]!.id).toBe(child);
    idStore.fromLoaded(loaded, ["spawn"]);
    expect(spy).toHaveBeenCalledTimes(1);

    f.log("b", [u("@e1", "first"), u("@e?", "second"), u("@e99", "third"), u("@l?", "fourth")]);
    const raw = f.store().store;
    const aliased = f.store({ redact }).store;
    expect((await raw.view("b")).trace.events.map((e) => e.id)).toEqual(["@e1", "@e?", "@e99", "@l?"]);
    expect(await raw.event("b", "@e0", { redact })).toMatchObject({ id: "@e0", seq: 0, original: { id: "@e1" } });
    await expect(raw.event("b", "@l?", { redact })).rejects.toThrow("no event @l? in b");
    expect((await aliased.view("b")).trace.events.map((e) => e.id)).toEqual(["@e0", "@e1", "@e2", "@e3"]);
    for (const bogus of ["@e?", "@e99", "@l?", "@l1"]) {
      await expect(aliased.event("b", bogus)).rejects.toThrow(`no event ${bogus} in b`);
      const rec = await aliased.reconstruct("b", bogus);
      expect(rec).toEqual({ eventId: bogus, unavailable: ["event"], completeness: "unavailable" });
    }
  }, 60_000);
});
