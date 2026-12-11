import type { TraceViewResult } from '../../src/store/types.ts'
import type { TraceViewAppend } from '../../src/trace/view-delta.ts'

/** Apply one incremental `TraceViewAppend` delta to a cached view snapshot in tests. */
export function applyTraceDelta(current: TraceViewResult, delta: TraceViewAppend): TraceViewResult {
  const { traceId, session, agents, skipped, sourceFiles, view, events, summary, bytes, revision } = delta
  return {
    traceId,
    trace: {
      ...current.trace,
      session,
      agents,
      skipped,
      sourceFiles,
      view,
      events: [...current.trace.events, ...events],
    },
    summary,
    bytes,
    revision,
  }
}
