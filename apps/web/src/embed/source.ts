import type { EventDetail, ReportLocale, TraceViewAppend, TraceViewResult } from "@rivus/estela-core";
export { NoLogError, StaleError } from "@/workspace/model/load-session.ts";

export interface WorkspaceReportResult {
  readonly filename: string;
  readonly truncated: boolean;
  readonly events: number;
  readonly total: number;
}

export interface WorkspaceSource {
  open(): Promise<TraceViewResult>;
  refresh?: (current: TraceViewResult) => Promise<TraceViewResult | TraceViewAppend | undefined>;
  event(traceId: string, id: string): Promise<EventDetail>;
  subscribe?: (onUpdate: () => void) => () => void;
  exportReport?: (traceId: string, locale: ReportLocale) => Promise<WorkspaceReportResult>;
}
