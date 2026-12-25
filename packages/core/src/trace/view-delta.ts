import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type { FittedView, Trace, TraceEvent } from "@rivus/estela-kernel";
import type { TraceViewResult } from "../store/types.ts";
import { jsonBytes } from "@rivus/estela-kernel";
import { isPlainObject } from "es-toolkit/predicate";

const MAX_DELTA_BYTES = 512 * 1024;
export type TraceViewAppend = {
  kind: "append";
  traceId: string;
  baseRevision: number;
  revision: number;
  events: TraceEvent[];
  session: Trace["session"];
  agents: Trace["agents"];
  skipped: Trace["skipped"];
  sourceFiles: string[];
  view: Trace["view"];
  summary: SessionSummary;
  bytes: number;
};
export type TraceRefreshUpdate =
  | { kind: "unchanged"; revision: number }
  | { kind: "append"; revision: number; delta: TraceViewAppend }
  | { kind: "reset"; revision: number };
export type TraceRefreshResult = {
  update: TraceRefreshUpdate;
  readMs: number;
  watchedFiles: readonly string[];
  unavailableLanes: readonly string[];
};
export type DiffViewSnapshot = {
  view: FittedView;
  prints: Uint32Array;
  fullEvents?: readonly TraceEvent[];
  fullSession?: Trace["session"];
};
export type DiffTraceViewOptions = {
  traceId: string;
  baseRevision: number;
  nextRevision: number;
  summary: SessionSummary;
  maxDeltaBytes?: number;
};

const sameJson = (a: unknown, b: unknown): boolean =>
  Object.is(a, b)
    ? true
    : Array.isArray(a) && Array.isArray(b)
      ? a.length === b.length && a.every((item, i) => sameJson(item, b[i]))
      : isPlainObject(a) && isPlainObject(b)
        ? Object.keys(a).length === Object.keys(b).length &&
          Object.keys(a).every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]))
        : false;

const sameEventPrefix = (prev: DiffViewSnapshot, next: DiffViewSnapshot): boolean => {
  const [pe, ne] = [prev.view.trace.events, next.view.trace.events];
  return (
    ne.length >= pe.length &&
    pe.every((l, i) => {
      const r = ne[i]!;
      if (prev.prints[i] !== next.prints[i] || l.id !== r.id || l.shadowedBy !== r.shadowedBy || !sameJson(l, r)) {
        return false;
      }
      if (!prev.fullEvents || !next.fullEvents) {
        return true;
      }
      const [pf, nf] = [prev.fullEvents[i], next.fullEvents[i]];
      const checkFull = l.payload.$truncated !== undefined || r.payload.$truncated !== undefined || l.kind === "system";
      return Boolean(pf && nf && pf.id === nf.id) && (!checkFull || sameJson(pf, nf));
    })
  );
};

const makeDelta = (next: DiffViewSnapshot, opts: DiffTraceViewOptions, events: TraceEvent[]): TraceViewAppend => {
  const { session, agents, skipped, sourceFiles = [], view } = next.view.trace;
  const head = {
    kind: "append" as const,
    traceId: opts.traceId,
    baseRevision: opts.baseRevision,
    revision: opts.nextRevision
  };
  return {
    ...head,
    events,
    session,
    agents,
    skipped,
    sourceFiles,
    view,
    summary: opts.summary,
    bytes: next.view.bytes
  };
};

const hasSamePrefix = (prev: DiffViewSnapshot, next: DiffViewSnapshot): boolean => {
  const [p, n] = [prev.view.trace, next.view.trace];
  const [pf, nf] = [p.sourceFiles ?? [], n.sourceFiles ?? []];
  return (
    p.agent === n.agent &&
    p.agentVersion === n.agentVersion &&
    sameJson(p.view, n.view) &&
    sameJson(p.capabilities, n.capabilities) &&
    nf.length >= pf.length &&
    pf.every((f, i) => nf[i] === f) &&
    sameEventPrefix(prev, next)
  );
};

const isUnchangedSnapshot = (prev: DiffViewSnapshot, next: DiffViewSnapshot): boolean => {
  const [p, n] = [prev.view.trace, next.view.trace];
  if ((p.sourceFiles ?? []).length !== (n.sourceFiles ?? []).length) {
    return false;
  }
  const fullSame =
    (p.session.$truncated === undefined && n.session.$truncated === undefined) ||
    !prev.fullSession ||
    !next.fullSession ||
    sameJson(prev.fullSession, next.fullSession);
  return fullSame && sameJson(p.session, n.session) && sameJson(p.agents, n.agents) && sameJson(p.skipped, n.skipped);
};

export function diffTraceView(
  prev: DiffViewSnapshot | undefined,
  next: DiffViewSnapshot,
  opts: DiffTraceViewOptions
): TraceRefreshUpdate {
  const reset = { kind: "reset" as const, revision: opts.nextRevision };
  if (!prev || !hasSamePrefix(prev, next)) {
    return reset;
  }
  const [p, n] = [prev.view.trace, next.view.trace];
  if (n.events.length === p.events.length) {
    return isUnchangedSnapshot(prev, next) ? { kind: "unchanged", revision: opts.baseRevision } : reset;
  }
  const delta = makeDelta(next, opts, n.events.slice(p.events.length));
  return jsonBytes(delta) > (opts.maxDeltaBytes ?? MAX_DELTA_BYTES)
    ? reset
    : { kind: "append", revision: opts.nextRevision, delta };
}

export function viewAppendSince(
  prev: DiffViewSnapshot | undefined,
  next: DiffViewSnapshot,
  opts: DiffTraceViewOptions
): TraceViewAppend | undefined {
  const update = diffTraceView(prev, next, opts);
  if (update.kind === "append") {
    return update.delta;
  }
  const delta = update.kind === "unchanged" ? makeDelta(next, opts, []) : undefined;
  return delta && jsonBytes(delta) <= (opts.maxDeltaBytes ?? MAX_DELTA_BYTES) ? delta : undefined;
}

export const applyTraceAppend = (base: TraceViewResult, d: TraceViewAppend): TraceViewResult => {
  const { traceId, session, agents, skipped, sourceFiles, view, summary, bytes, revision } = d;
  const trace = {
    ...base.trace,
    session,
    agents,
    skipped,
    sourceFiles,
    view,
    events: [...base.trace.events, ...d.events]
  };
  return { kind: "full", traceId, trace, summary, bytes, revision };
};
