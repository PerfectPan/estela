import type { SessionSummary } from '@rivus/agent-kit/transcript'
import type { FittedView } from '@rivus/estela-kernel'
import type { Trace, TraceEvent } from '@rivus/estela-schema'
import { isPlainObject } from 'es-toolkit/predicate'

/** Maximum UTF-8 byte size of an `append` delta pushed over `trace-follow`; larger bursts downgrade to `reset`. */
const MAX_DELTA_BYTES = 512 * 1024

/** Incremental tail-append delta against a prior view snapshot (`baseRevision`). */
export interface TraceViewAppend {
  traceId: string
  /** Revision this delta applies to; a client at another revision falls back to `get-trace-view`. */
  baseRevision: number
  /** New revision after applying this delta. */
  revision: number
  /** Newly appended view events (already redacted, aliased, capped, and `sourceFiles`-indexed). */
  events: TraceEvent[]
  /** Updated trace-level metadata (small compared to `events`). */
  session: Trace['session']
  agents: Trace['agents']
  skipped: Trace['skipped']
  sourceFiles: string[]
  view: Trace['view']
  summary: SessionSummary
  /** Serialized byte size of the full view trace at `revision`. */
  bytes: number
}

/** Result of comparing a reloaded trace against the previously cached view. */
export type TraceRefreshUpdate =
  | { kind: 'unchanged'; revision: number }
  | { kind: 'append'; revision: number; delta: TraceViewAppend }
  | { kind: 'reset'; revision: number }

export interface TraceRefreshResult {
  update: TraceRefreshUpdate
  /** Wall-clock milliseconds spent loading, stamping, and projecting the refreshed trace. */
  readMs: number
  /** Every source file path observed for the refreshed session (main target + subagents). */
  watchedFiles: readonly string[]
  /** Recorded ids of subagent lanes whose log was unavailable on the refreshed trace. */
  unavailableLanes: readonly string[]
}

export interface DiffViewSnapshot {
  view: FittedView
  prints: Uint32Array
  /** Uncapped full events (without originals) used to detect same-length rewrites beyond the view string cap. */
  fullEvents?: readonly TraceEvent[]
  /** Uncapped session metadata used when `view.trace.session.$truncated` is set. */
  fullSession?: Trace['session']
}

export interface DiffTraceViewOptions {
  traceId: string
  baseRevision: number
  nextRevision: number
  summary: SessionSummary
  maxDeltaBytes?: number
}

/** Deep equality for view JSON values (primitives, arrays, plain objects); avoids pulling full `isEqual` into bundles. */
function sameJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameJson(item, right[index]))
  }
  if (!isPlainObject(left) || !isPlainObject(right)) {
    return false
  }
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) {
    return false
  }
  return keys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]))
}

function sameHeader(prev: Trace, next: Trace): boolean {
  return (
    prev.agent === next.agent
    && prev.agentVersion === next.agentVersion
    && prev.view?.maxString === next.view?.maxString
    && prev.view?.withinBudget === next.view?.withinBudget
    && sameJson(prev.capabilities, next.capabilities)
  )
}

function isSourceFilesPrefix(prevFiles: readonly string[], nextFiles: readonly string[]): boolean {
  if (nextFiles.length < prevFiles.length) {
    return false
  }
  for (let i = 0; i < prevFiles.length; i++) {
    if (prevFiles[i] !== nextFiles[i]) {
      return false
    }
  }
  return true
}

function sameEventPrefix(prev: DiffViewSnapshot, next: DiffViewSnapshot): boolean {
  const prevEvents = prev.view.trace.events
  const nextEvents = next.view.trace.events
  if (nextEvents.length < prevEvents.length) {
    return false
  }
  for (let i = 0; i < prevEvents.length; i++) {
    if (prev.prints[i] !== next.prints[i]) {
      return false
    }
    const left = prevEvents[i]!
    const right = nextEvents[i]!
    if (left.id !== right.id || left.shadowedBy !== right.shadowedBy || !sameJson(left, right)) {
      return false
    }
    if (prev.fullEvents && next.fullEvents) {
      const prevFull = prev.fullEvents[i]
      const nextFull = next.fullEvents[i]
      if (!prevFull || !nextFull || prevFull.id !== nextFull.id) {
        return false
      }
      if (
        (left.payload.$truncated !== undefined || right.payload.$truncated !== undefined || left.kind === 'system')
        && !sameJson(prevFull, nextFull)
      ) {
        return false
      }
    }
  }
  return true
}

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

/**
 * Compares two view snapshots and produces an exact `unchanged`, `append`, or `reset` update.
 * Any change to earlier events (compaction `shadowedBy`, rewrite, duplicate-id re-aliasing),
 * `maxString` budget step-down, `capabilities`, or `sourceFiles` prefix falls back to `reset`.
 */
export function diffTraceView(
  prev: DiffViewSnapshot | undefined,
  next: DiffViewSnapshot,
  opts: DiffTraceViewOptions,
): TraceRefreshUpdate {
  if (!prev) {
    return { kind: 'reset', revision: opts.nextRevision }
  }
  const prevTrace = prev.view.trace
  const nextTrace = next.view.trace
  const prevFiles = prevTrace.sourceFiles ?? []
  const nextFiles = nextTrace.sourceFiles ?? []

  if (!sameHeader(prevTrace, nextTrace) || !isSourceFilesPrefix(prevFiles, nextFiles) || !sameEventPrefix(prev, next)) {
    return { kind: 'reset', revision: opts.nextRevision }
  }

  const prevLen = prevTrace.events.length
  const nextLen = nextTrace.events.length
  if (nextLen === prevLen) {
    const fullSessionSame =
      (prevTrace.session.$truncated === undefined && nextTrace.session.$truncated === undefined)
      || prev.fullSession === undefined
      || next.fullSession === undefined
      || sameJson(prev.fullSession, next.fullSession)
    const metadataSame =
      prevFiles.length === nextFiles.length
      && fullSessionSame
      && sameJson(prevTrace.session, nextTrace.session)
      && sameJson(prevTrace.agents, nextTrace.agents)
      && sameJson(prevTrace.skipped, nextTrace.skipped)
    return metadataSame
      ? { kind: 'unchanged', revision: opts.baseRevision }
      : { kind: 'reset', revision: opts.nextRevision }
  }

  const delta: TraceViewAppend = {
    traceId: opts.traceId,
    baseRevision: opts.baseRevision,
    revision: opts.nextRevision,
    events: nextTrace.events.slice(prevLen),
    session: nextTrace.session,
    agents: nextTrace.agents,
    skipped: nextTrace.skipped,
    sourceFiles: nextFiles,
    view: nextTrace.view,
    summary: opts.summary,
    bytes: next.view.bytes,
  }
  const limit = opts.maxDeltaBytes ?? MAX_DELTA_BYTES
  if (jsonBytes(delta) > limit) {
    return { kind: 'reset', revision: opts.nextRevision }
  }
  return { kind: 'append', revision: opts.nextRevision, delta }
}

/**
 * Returns a compact `TraceViewAppend` delta against `prev` when the prefix is unchanged (including
 * a 0-event delta on identical events so a stamp-keyed `traceId` can rotate without transferring a
 * full view), or `undefined` when the caller should return a full `TraceViewResult`.
 */
export function viewAppendSince(
  prev: DiffViewSnapshot | undefined,
  next: DiffViewSnapshot,
  opts: DiffTraceViewOptions,
): TraceViewAppend | undefined {
  const update = diffTraceView(prev, next, opts)
  if (update.kind === 'append') {
    return update.delta
  }
  if (update.kind === 'unchanged') {
    const delta: TraceViewAppend = {
      traceId: opts.traceId,
      baseRevision: opts.baseRevision,
      revision: opts.nextRevision,
      events: [],
      session: next.view.trace.session,
      agents: next.view.trace.agents,
      skipped: next.view.trace.skipped,
      sourceFiles: next.view.trace.sourceFiles ?? [],
      view: next.view.trace.view,
      summary: opts.summary,
      bytes: next.view.bytes,
    }
    const limit = opts.maxDeltaBytes ?? MAX_DELTA_BYTES
    return jsonBytes(delta) > limit ? undefined : delta
  }
  return undefined
}
