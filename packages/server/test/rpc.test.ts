import type { ExportReportInput, ListSessionsQuery, LoadProgress, TraceFollowEvent } from "@rivus/estela-core";
import type { Trace } from "@rivus/estela-kernel";
import type { StreamSink } from "devframe/utils/streaming-channel";
import { CURRENT_TRACE_ID, TRACE_FOLLOW_CHANNEL, TraceStore } from "@rivus/estela-core";
import { createStreamSink } from "devframe/utils/streaming-channel";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as z from "zod/mini";
import { createServerFunctions, SUBSCRIBE_GRACE_MS } from "../src/rpc/index.ts";
import { createFollowTrace, type FollowRpcContext, type TraceFollowSource } from "../src/rpc/trace-follow.ts";
import type { TraceRpcContext } from "../src/rpc/trace-view.ts";
import { traceOf, userEv } from "./support/helpers.ts";

const SIZE = 1000;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const wireHandler = z.function({ input: [z.optional(z.unknown())], output: z.promise(z.unknown()) });
const wireSetup = z.function({ input: [z.unknown()], output: z.promise(z.object({ handler: wireHandler })) });
const wire = async (def: { setup?: unknown }) => {
  const owner = {};
  return (await z.parse(wireSetup, def.setup)({ rpc: { getCurrentRpcSession: () => ({ meta: owner }) } })).handler;
};
const makeTrace = (id: string, text = id): Trace => {
  const ev = {
    ...userEv("u1", 0, text),
    source: { file: id, offset: 0, length: 1, line: 1 },
    original: { id: "u1", text }
  };
  return traceOf([ev], { session: { id }, capabilities: ["requests"] });
};
const emptyStore = () =>
  new TraceStore({
    resolve: () => undefined,
    load: async () => {
      throw new Error("unused");
    },
    fs: { stat: async () => undefined, async *read() {} }
  });

function streamHarness<T>() {
  const [sinks, chunks] = [[] as StreamSink<T>[], new Map<string, T[]>()];
  const owner: { subscribedStreams?: Set<string> } = {};
  const start = () => {
    const sink = createStreamSink<T>({ replayWindow: 1 });
    const list: T[] = [];
    chunks.set(sink.id, list);
    sink.events.on("chunk", (_seq, c) => list.push(c));
    sinks.push(sink);
    return sink;
  };
  const ctx = { rpc: { getCurrentRpcSession: () => ({ meta: owner }), streaming: { create: () => ({ start }) } } };
  return { sinks, chunks, owner, ctx };
}

async function openView(label = (k: string) => k) {
  const signals = new Map<string, AbortSignal>();
  const releases = new Map<string, () => void>();
  const progress = new Map<string, (bytes: number) => void>();
  const fs = {
    async *read() {
      yield new Uint8Array();
    },
    stat: async () => ({ kind: "file" as const, size: SIZE, mtimeMs: 0 })
  };
  const store = new TraceStore({
    resolve: (id) => ({ key: id, target: { path: id } }),
    fs,
    load: (s, opts) =>
      new Promise((resolve, reject) => {
        signals.set(s.key, opts.signal);
        progress.set(s.key, opts.onProgress);
        releases.set(s.key, () => resolve({ trace: makeTrace(s.key, label(s.key)), canonical: false }));
        opts.signal.addEventListener("abort", () => reject(opts.signal.reason));
      })
  });
  const stream = streamHarness<LoadProgress>();
  const fns = createServerFunctions({ store });
  const ctx = stream.ctx as TraceRpcContext;
  const rpc = {
    load: (await fns[1]!.setup!(ctx)).handler!,
    view: (await fns[2]!.setup!(ctx)).handler!,
    reconstruct: (await fns[4]!.setup!(ctx)).handler!
  };
  return { ...stream, signals, releases, progress, rpc };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("RPC handlers", () => {
  it("registers functions in order, validates inputs, handles absent services, and defaults reconstruct to current", async () => {
    const [seenList, seenExport]: [ListSessionsQuery[], ExportReportInput[]] = [[], []];
    const emptyList = {
      agents: [],
      rows: [],
      complete: true as const,
      content: { status: "disabled" as const },
      pending: 0,
      revision: 0,
      pricesVersion: "p"
    };
    const fns = createServerFunctions({
      store: emptyStore(),
      listSessions: async (q) => {
        seenList.push(q);
        return emptyList;
      },
      exportReport: async (i) => {
        seenExport.push(i);
        return { path: "~/r/index.html", included: 0, total: 0 };
      }
    });
    const expected = "list-sessions,load-trace,get-trace-view,get-event,reconstruct,export-report,follow-trace".split(
      ","
    );
    expect(fns.map((f) => f.name)).toEqual(expected);

    const listH = await wire(fns[0]!);
    await listH();
    await listH(null);
    await listH({ query: "auth", since: 3, first: ["a"], extra: true });
    expect(seenList).toEqual([{}, {}, { query: "auth", since: 3, first: ["a"] }]);
    const badList: [unknown, string][] = [
      [[], "list-sessions: expected an object"],
      [{ query: "a".repeat(1001) }, "list-sessions: query must be a string of at most 1000 characters"],
      [{ since: -1 }, "list-sessions: since must be a non-negative integer"],
      [
        { first: Array.from({ length: 501 }, () => "a") },
        "list-sessions: first must be an array of at most 500 trace ids"
      ]
    ];
    for (const [inp, msg] of badList) {
      await expect(listH(inp)).rejects.toEqual(new TypeError(msg));
    }

    const expH = await wire(fns[5]!);
    await expH({ traceId: "r", locale: "zh-CN" });
    await expH({ traceId: "r", locale: "fr" });
    expect(seenExport).toEqual([
      { traceId: "r", locale: "zh-CN" },
      { traceId: "r", locale: undefined }
    ]);
    await expect(expH({})).rejects.toEqual(new Error("export-report needs a trace id"));

    const traces: Record<string, Trace> = { a: makeTrace("a", "hi"), current: makeTrace("current", "launch") };
    const bare = createServerFunctions({
      store: new TraceStore({
        resolve: (id) => (id in traces ? { key: id, target: { path: id } } : undefined),
        load: async (s) => ({ trace: traces[s.target.path]!, canonical: true }),
        fs: { stat: async (p) => (p in traces ? { kind: "file", size: 1, mtimeMs: 1 } : undefined), async *read() {} }
      })
    });
    await expect((await wire(bare[0]!))()).rejects.toThrow("list-sessions is not available");
    await expect((await wire(bare[5]!))({ traceId: "a" })).rejects.toThrow(
      "export-report is available only on the dev server"
    );
    const badWire: [number, unknown, string][] = [
      [1, { traceId: 1 }, "load-trace needs a trace id"],
      [2, {}, "get-trace-view needs a trace id"],
      [3, { traceId: "a", id: 1 }, "get-event needs an event id"],
      [4, {}, "reconstruct needs an event id"],
      [4, { traceId: 1, eventId: "u1" }, "reconstruct: traceId must be a string; leave it out for the current session"]
    ];
    for (const [idx, inp, msg] of badWire) {
      await expect((await wire(bare[idx]!))(inp)).rejects.toEqual(new TypeError(msg));
    }
    await expect((await wire(bare[3]!))({ traceId: "missing", id: "u1" })).rejects.toThrow("unknown trace id: missing");
    expect(await (await wire(bare[4]!))({ traceId: null, eventId: "u1" })).toMatchObject({
      eventId: "u1",
      visibleIds: ["u1"]
    });
  });

  it("streams load-trace and follow-trace, cancels/supersedes, enforces SUBSCRIBE_GRACE_MS, and isolates stores", async () => {
    const h = await openView();
    const started = await h.rpc.load({ traceId: "a" });
    if (started.cached) {
      throw new Error("expected uncached");
    }
    const viewing = h.rpc.view({ traceId: "a" });
    await new Promise((r) => setTimeout(r, 120));
    h.progress.get("a")!(400);
    h.releases.get("a")!();
    expect((await viewing).trace.events[0]!.payload.text).toBe("a");
    await tick();
    expect(h.sinks[0]!.closed).toBe(true);
    expect(h.chunks.get(started.loadId)).toEqual([0, 400, SIZE].map((bytesRead) => ({ bytesRead, totalBytes: SIZE })));
    expect(await h.rpc.load({ traceId: "a" })).toEqual({ cached: true, totalBytes: SIZE });

    const ab = await openView();
    await ab.rpc.load({ traceId: "a" });
    const pAb = ab.rpc.view({ traceId: "a" });
    await tick();
    ab.sinks[0]!.abort("cancelled");
    await expect(pAb).rejects.toThrow("load of a was cancelled");

    const sup = await openView();
    await sup.rpc.load({ traceId: "a" });
    const oldView = sup.rpc.view({ traceId: "a" });
    await sup.rpc.load({ traceId: CURRENT_TRACE_ID });
    await expect(oldView).rejects.toThrow("cancelled");
    sup.releases.get(CURRENT_TRACE_ID)!();
    await sup.rpc.view({ traceId: CURRENT_TRACE_ID });
    expect(await sup.rpc.reconstruct({ eventId: "u1" })).toMatchObject({ visibleIds: ["u1"] });

    const [a, b] = [await openView((k) => `A:${k}`), await openView((k) => `B:${k}`)];
    const [va, vb] = [a.rpc.view({ traceId: "x" }), b.rpc.view({ traceId: "x" })];
    await tick();
    a.releases.get("x")!();
    b.releases.get("x")!();
    expect([(await va).trace.events[0]!.payload.text, (await vb).trace.events[0]!.payload.text]).toEqual([
      "A:x",
      "B:x"
    ]);

    vi.useFakeTimers();
    const hg = await openView();
    await hg.rpc.load({ traceId: "a" });
    vi.advanceTimersByTime(SUBSCRIBE_GRACE_MS + 1);
    expect(hg.signals.get("a")!.aborted).toBe(true);
    const sub = await hg.rpc.load({ traceId: "b" });
    if (sub.cached) {
      throw new Error("expected uncached");
    }
    hg.owner.subscribedStreams = new Set([`estela:load-progress\x1F${sub.loadId}`]);
    vi.advanceTimersByTime(SUBSCRIBE_GRACE_MS + 1);
    expect(hg.signals.get("b")!.aborted).toBe(false);

    const listeners = new Set<(e: TraceFollowEvent) => void>();
    let releases = 0;
    const source: TraceFollowSource = {
      follow: async () => ({
        revision: 3,
        onEvent: (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        release: () => {
          releases += 1;
        }
      })
    };
    const fs = streamHarness<TraceFollowEvent>();
    const followH = (await createFollowTrace(source).setup!(fs.ctx as FollowRpcContext)).handler!;
    const f1 = await followH({ traceId: "abc" });
    fs.owner.subscribedStreams = new Set([`estela:${TRACE_FOLLOW_CHANNEL}\x1F${f1.followId}`]);
    const emitted: TraceFollowEvent = { kind: "reset", revision: 4, updatedAt: 1000 };
    listeners.forEach((l) => l(emitted));
    expect(fs.chunks.get(f1.followId)).toEqual([expect.objectContaining({ kind: "watching", revision: 3 }), emitted]);
    fs.sinks[0]!.abort("cancelled");
    expect([releases, listeners.size]).toEqual([1, 0]);

    const fs2 = streamHarness<TraceFollowEvent>();
    await (
      await createFollowTrace(source).setup!(fs2.ctx as FollowRpcContext)
    ).handler!({ traceId: "abc" });
    vi.advanceTimersByTime(SUBSCRIBE_GRACE_MS);
    expect([releases, fs2.sinks[0]!.signal.aborted]).toEqual([2, true]);

    const missH = (await createFollowTrace(undefined).setup!(fs2.ctx as FollowRpcContext)).handler!;
    await expect(missH({ traceId: "abc" })).rejects.toThrow("live follow is not available");
    await expect(missH({} as { traceId: string })).rejects.toThrow("follow-trace needs a trace id");
  });
});
