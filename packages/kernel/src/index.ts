export { readRange, type SessionFs } from './trace/fs.ts'
export {
  ATIF_SCHEMA_VERSION,
  toAtif,
  type AtifAgent,
  type AtifFinalMetrics,
  type AtifMetrics,
  type AtifObservation,
  type AtifObservationResult,
  type AtifStep,
  type AtifSubagentRef,
  type AtifToolCall,
  type AtifTrajectory,
} from './export/atif.ts'
export {
  OTLP_SEMCONV_VERSION,
  toOtlp,
  type OtlpAnyValue,
  type OtlpExportTraceRequest,
  type OtlpKeyValue,
  type OtlpSpan,
} from './export/otlp.ts'
export {
  diffContext,
  type ContextDiff,
  type ContextDiffRejection,
  type ContextDiffResult,
  type SlotDiff,
  type SystemDiff,
  type TokenDiff,
  type ToolsDiff,
} from './context/diff.ts'
export { fold, summaryOf, type TraceFold } from './projection/fold.ts'
export { eventMatcher } from './projection/event-search.ts'
export { pairToolResults } from './projection/tool-results.ts'
export { projectBottlenecks, type ToolBreakdown } from './projection/bottlenecks.ts'
export { compareSessions, type SessionComparison } from './projection/compare-sessions.ts'
export { isCanonicalTraceFile } from './trace/load.ts'
export { mainAgentId } from './trace/lanes.ts'
export {
  projectLanes,
  projectRequests,
  type LaneMarker,
  type RequestEntry,
  type TimelineLane,
} from './projection/timeline.ts'
export {
  foldHookRuns,
  hiddenAfterCompaction,
  projectTurns,
  type Turn,
  type TurnRow,
  type TurnTotals,
} from './projection/turns.ts'
export {
  costOfEvents,
  priceRequestUsage,
  priceTrace,
  sumCosts,
  UNPRICED_REASONS,
  type CostTotal,
  type RequestCost,
  type TraceCost,
  type TracePricing,
  type UnpricedReason,
} from './cost/price-trace.ts'
export { reconstruct } from './context/reconstruct.ts'
export { snapshotPricing } from './cost/snapshot-pricing.ts'
export { capStrings, fitView, toView, VIEW_BUDGET_BYTES, type FittedView } from './trace/view.ts'
