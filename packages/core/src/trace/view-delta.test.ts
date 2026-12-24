import type { Trace, TraceEvent } from "@rivus/estela-kernel";
import { fitView, fold, summaryOf } from "@rivus/estela-kernel";
import { describe, expect, it } from "vite-plus/test";
import { fingerprints } from "../store/source-check.ts";
import type { TraceViewResult } from "../store/types.ts";
import { evOf, traceOf as baseTrace } from "../../test/support/store-fixture.ts";
import { applyTraceAppend, diffTraceView, viewAppendSince, type DiffViewSnapshot } from "./view-delta.ts";

const ev = (id: string, seq: number, text: string, file = "/logs/a.jsonl"): TraceEvent => ({
  ...evOf(id, seq, text, file),
  original: { id, seq, text }
});
const traceOf = (events: TraceEvent[], extra: Partial<Trace> = {}): Trace =>
  baseTrace(events, {
    agent: "claude",
    agentVersion: "1.0.0",
    session: { id: "s1", title: "Initial" },
    capabilities: ["usage", "compaction"],
    ...extra
  });

function snap(trace: Trace, maxBytes?: number) {
  const view = fitView(trace, maxBytes === undefined ? undefined : { maxBytes });
  const summary = summaryOf(fold(trace));
  const s: DiffViewSnapshot = { view, prints: fingerprints(trace) };
  const res: TraceViewResult = {
    kind: "full",
    traceId: "t1",
    trace: view.trace,
    summary,
    bytes: view.bytes,
    revision: 1
  };
  return { s, summary, res };
}

const diff = (prev: DiffViewSnapshot | undefined, next: ReturnType<typeof snap>, maxDeltaBytes?: number) =>
  diffTraceView(prev, next.s, {
    traceId: "t1",
    baseRevision: 1,
    nextRevision: 2,
    summary: next.summary,
    maxDeltaBytes
  });

describe("diffTraceView and applyTraceAppend", () => {
  it("appends tail writes identically to fitView and detects unchanged vs reset conditions", () => {
    const [e0, e1] = [ev("u1", 0, "hello"), ev("u2", 1, "world")];
    const prev = snap(traceOf([e0]));
    const next = snap(
      traceOf([e0, e1, ev("u3", 2, "sub", "/logs/sub/a.jsonl")], {
        session: { id: "s1", title: "Updated" },
        agents: [{ id: "main" }, { id: "sub-1", parentId: "main" }]
      })
    );
    const upd = diff(prev.s, next);
    if (upd.kind !== "append") {
      throw new Error("expected append");
    }
    expect(upd.delta.events.map((e) => e.id)).toEqual(["u2", "u3"]);
    expect(upd.delta.sourceFiles).toEqual(["/logs/a.jsonl", "/logs/sub/a.jsonl"]);
    expect(applyTraceAppend(prev.res, upd.delta)).toEqual({ ...next.res, revision: 2 });

    const reset = { kind: "reset", revision: 2 };
    expect(diff(prev.s, snap(traceOf([e0])))).toEqual({ kind: "unchanged", revision: 1 });
    expect(diff(prev.s, snap(traceOf([e0], { session: { id: "s1", title: "After" } })))).toEqual(reset);
    const cmp: TraceEvent = {
      id: "c1",
      seq: 1,
      ts: 2000,
      kind: "compaction",
      payload: { preTokens: 1000, postTokens: 200 },
      source: { file: "/logs/a.jsonl", offset: 100, length: 50, line: 2 },
      original: { id: "c1" }
    };
    expect(diff(prev.s, snap(traceOf([{ ...e0, shadowedBy: "c1" }, cmp])))).toEqual(reset);
    const two = snap(traceOf([e0, e1]));
    expect(diff(two.s, snap(traceOf([ev("u1", 0, "edited"), e1, ev("u3", 2, "new")])))).toEqual(reset);
    expect(diff(two.s, prev)).toEqual(reset);

    const [big0, big1] = [ev("u1", 0, "x".repeat(2000)), ev("u2", 1, "y".repeat(2000))];
    const [pFit, nFit] = [snap(traceOf([big0]), 5000), snap(traceOf([big0, big1]), 4200)];
    expect(pFit.s.view.trace.view?.maxString).toBeGreaterThan(nFit.s.view.trace.view?.maxString ?? 0);
    expect(diff(pFit.s, nFit)).toEqual(reset);
    expect(diff(prev.s, snap(traceOf([e0, big1])), 512)).toEqual(reset);
    expect(diff(undefined, next)).toEqual(reset);

    const hugeMeta = traceOf([e0]);
    hugeMeta.session.tools = Array.from({ length: 200 }, (_, i) => `tool-${i}-${"x".repeat(3000)}`);
    const hm = snap(hugeMeta);
    const cap = viewAppendSince(hm.s, hm.s, { traceId: "s2", baseRevision: 1, nextRevision: 2, summary: hm.summary });
    expect(cap).toBeUndefined();
  });
});
