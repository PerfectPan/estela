import type { RpcDefinitionsToFunctionsWithNamespace } from 'devframe/rpc'
import type { ServerServices } from './functions/service.ts'
import { createListSessions } from './functions/list-sessions.ts'
import { createExportReport, createReportTrace } from './functions/report.ts'
import { createFollowTrace } from './functions/trace-follow.ts'
import { createTraceFunctions } from './functions/trace-view.ts'

export const NAMESPACE = 'estela'

export function createServerFunctions(services: ServerServices) {
  const { loadTrace, getTraceView, getEvent, reconstructAt } = createTraceFunctions(services.store)
  return [
    createListSessions(services),
    loadTrace,
    getTraceView,
    getEvent,
    reconstructAt,
    createExportReport(services.exportReport),
    createFollowTrace(services.followTrace),
  ] as const
}

/** Registered only when DevFrame builds a static report: the one argument-free snapshot it bakes. */
export function createReportFunctions(services: Pick<ServerServices, 'reportSource'>) {
  return [createReportTrace(services.reportSource)] as const
}

export type ServerFunctions = ReturnType<typeof createServerFunctions>
export type ReportFunctions = ReturnType<typeof createReportFunctions>

export {
  createReportSource,
  type ExportReportInput,
  type ExportReportResult,
  type ReportSource,
} from './functions/report.ts'
export type { ServerServices } from './functions/service.ts'
export { SUBSCRIBE_GRACE_MS } from './functions/stream-lifecycle.ts'
export { LOAD_PROGRESS_CHANNEL, type LoadTraceResult } from './functions/trace-view.ts'
export {
  TRACE_FOLLOW_CHANNEL,
  type FollowTraceResult,
  type TraceFollowEvent,
  type TraceFollowHandle,
  type TraceFollowSource,
} from './functions/trace-follow.ts'
export {
  emptySessionsSignal,
  SESSIONS_STATE,
  type AgentListEntry,
  type ListSessionsQuery,
  type ListSessionsResult,
  type SessionContentHit,
  type SessionError,
  type SessionListRow,
  type SessionsSignal,
} from './sessions/list-state.ts'
export { createSessionPublisher, type SessionPublisher } from './sessions/publisher.ts'

declare module 'devframe' {
  interface DevframeRpcServerFunctions extends RpcDefinitionsToFunctionsWithNamespace<
    typeof NAMESPACE,
    readonly [...ServerFunctions, ...ReportFunctions]
  > {}
}
