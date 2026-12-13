import type { EventDetail, ReportLocale, TraceViewAppend, TraceViewResult } from '@rivus/estela-core'
export { NoLogError, StaleError } from '@/workspace/model/load-errors.ts'

export interface WorkspaceReportResult {
  readonly filename: string
  readonly truncated: boolean
  readonly events: number
  readonly total: number
}

/** Host-provided data source for `<estela-workspace>`. */
export interface WorkspaceSource {
  /** Opens the session and resolves when its log is read and the view is built. Called again on every retry. */
  open(): Promise<TraceViewResult>
  /**
   * Optional incremental refresh from the currently displayed snapshot: returns `undefined` when
   * unchanged, a `TraceViewAppend` delta for tail appends, or a full `TraceViewResult` on reset.
   * Falls back to `open()` when omitted.
   */
  refresh?: (current: TraceViewResult) => Promise<TraceViewResult | TraceViewAppend | undefined>
  /** One event in full, of the view identified by `traceId` (the id returned by `open`). */
  event(traceId: string, id: string): Promise<EventDetail>
  /**
   * Optional live-update subscription: invokes `onUpdate` whenever the session may have new durable
   * writes on disk. Returns an unsubscribe function called on pause, unmount, or session switch.
   */
  subscribe?: (onUpdate: () => void) => () => void
  /**
   * Optional static HTML report export for the displayed snapshot (`traceId`) in `locale`.
   * When omitted, `<estela-workspace>` renders no Export report control.
   */
  exportReport?: (traceId: string, locale: ReportLocale) => Promise<WorkspaceReportResult>
}
