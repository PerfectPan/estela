import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type { ReconstructResult } from "@rivus/estela-kernel";
import type { ReportLocale } from "./report/build.ts";
import type { EventDetail, TraceViewResult } from "./store/types.ts";
import type { TraceViewAppend } from "./trace/view-delta.ts";

export const NAMESPACE = "estela" as const;
export const SESSIONS_STATE = "sessions" as const;
export const LOAD_PROGRESS_CHANNEL = "load-progress" as const;
export const TRACE_FOLLOW_CHANNEL = "trace-follow" as const;

export type ListSessionsQuery = { query?: string; since?: number; first?: string[] };
export type AgentListEntry = { id: string; displayName: string; count: number; checked?: string };
export type SessionError = { reason: string; line?: number; file?: string };
export type SessionRowHead = {
  traceId: string;
  agent: string;
  title?: string;
  project?: string;
  cwd?: string;
  startedAt?: number;
  lastActiveAt: number;
  sizeBytes: number;
  firstPrompt?: string;
};
export type SessionRowCost =
  | { status: "none"; unpricedRequests: number }
  | { status: "priced"; usd: number; unpricedRequests: number };
export type SessionListRow = SessionRowHead &
  (
    | { state: "pending" }
    | { state: "failed"; error: SessionError }
    | ({ state: "ready"; shape?: number[]; cost?: SessionRowCost } & Omit<SessionSummary, "contextShape">)
  );
export type SessionContentHit = {
  traceId: string;
  position: number;
  kind: "assistant" | "reasoning" | "tool_result";
  ts: number;
  offset: number;
  length: number;
  before: string;
  match: string;
  after: string;
};
export type ContentSearchStatus =
  | { status: "disabled" }
  | { status: "idle" }
  | { status: "results"; hits: SessionContentHit[]; pending: boolean; skipped: number };
export type ListSessionsBase = {
  agents: AgentListEntry[];
  rows: SessionListRow[];
  matches?: string[];
  content: ContentSearchStatus;
  pending: number;
  revision: number;
  pricesVersion: string;
};
export type ListSessionsResult = ListSessionsBase & ({ complete: true } | { complete: false; removed: string[] });
export type SessionsSignal = { revision: number; pending: number };
export const emptySessionsSignal = (): SessionsSignal => ({ revision: 0, pending: 0 });
export type LoadTraceResult =
  | { cached: true; totalBytes: number }
  | { cached: false; loadId: string; totalBytes: number };
export type TraceFollowEvent =
  | { kind: "watching"; revision: number; updatedAt: number }
  | { kind: "append"; revision: number; updatedAt: number; delta: TraceViewAppend }
  | { kind: "reset"; revision: number; updatedAt: number }
  | { kind: "error"; revision: number; updatedAt: number; reason: string };
export type FollowTraceResult = { followId: string; revision: number };
export type ExportReportInput = { traceId: string; locale?: ReportLocale };
export type ExportReportResult = { path: string; included: number; total: number };
export interface EstelaRpcFunctions {
  "estela:list-sessions": (input?: ListSessionsQuery) => Promise<ListSessionsResult>;
  "estela:load-trace": (input: { traceId: string }) => Promise<LoadTraceResult>;
  "estela:get-trace-view": (input: { traceId: string }) => Promise<TraceViewResult>;
  "estela:get-event": (input: { traceId: string; id: string; revision?: number }) => Promise<EventDetail>;
  "estela:reconstruct": (input: { traceId?: string; eventId: string }) => Promise<ReconstructResult>;
  "estela:export-report": (input: ExportReportInput) => Promise<ExportReportResult>;
  "estela:follow-trace": (input: { traceId: string }) => Promise<FollowTraceResult>;
}
