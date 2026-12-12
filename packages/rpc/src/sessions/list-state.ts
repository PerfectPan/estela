import type { SessionSummary } from '@rivus/agent-kit/transcript'

export interface ListSessionsQuery {
  /** Literal substring matched in the server’s session index. */
  query?: string
  /** Return only rows that changed after this revision. Omit for every row. */
  since?: number
  /** Trace ids of the rows to summarize before the rest, for example the rows on screen. Concurrency stays at 4. */
  first?: string[]
}

export interface AgentListEntry {
  id: string
  displayName: string
  count: number
  /** Set when the agent has no sessions: the root that was checked, with `~` for the home directory. */
  checked?: string
}

export interface SessionError {
  reason: string
  line?: number
  /** File with `~` for the home directory. */
  file?: string
}

/**
 * Head fields, then summary numbers. A number is `undefined` until a summary exists or when the agent
 * does not record it. `contextShape` is sent as `shape`: the same points scaled to 0–100 of the
 * session's largest request, which is all the preview draws and a third of the bytes.
 */
export interface SessionListRow extends Omit<SessionSummary, 'contextShape'> {
  /** Input tokens per request, scaled to 0–100 (integers). */
  shape?: number[]
  /** Opaque id (hash of agent and path) the browser opens the session by. The server maps it back to a file. */
  traceId: string
  agent: string
  title?: string
  project?: string
  /** Working directory with `~` for the home directory. */
  cwd?: string
  startedAt?: number
  lastActiveAt: number
  sizeBytes: number
  firstPrompt?: string
  /**
   * List price of the session's priced requests at `ListSessionsResult.pricesVersion`; absent when none is priced or
   * the summary is not done. Never 0 for "unknown".
   */
  costUsd?: number
  /**
   * Requests the cost leaves out (no usage, no model, or no price); 0 when every request is priced or there are none.
   * Absent while the summary is pending or failed, or when the reader gives no request usage to price.
   */
  unpricedRequests?: number
  /** A summary is still being computed. */
  pending: boolean
  /** "Could not read": discover or summarize failed. */
  error?: SessionError
}

/** The first matching event in one session. The workspace resolves its position against the loaded view. */
export interface SessionContentHit {
  traceId: string
  position: number
  kind: 'assistant' | 'reasoning' | 'tool_result'
  ts: number
  offset: number
  length: number
  before: string
  match: string
  after: string
}

export interface ListSessionsResult {
  agents: AgentListEntry[]
  /** Every row without `since`; otherwise only rows changed after `since`. */
  rows: SessionListRow[]
  /** `rows` is the full list, so the client replaces instead of merging. */
  complete: boolean
  /** With `since`: trace ids of the rows removed after `since` (the file is gone). */
  removed?: string[]
  /** With `query`: trace ids of the matching rows, from the index. */
  matches?: string[]
  /** Available in the browser when the catalog can index event text. */
  contentEnabled?: true
  /** Query-scoped results, independent of the row delta. Repeat the query while indexing is pending. */
  content?: { hits: SessionContentHit[]; pending: boolean; skipped: number }
  /** Rows whose summary is not done yet. */
  pending: number
  /** Increases whenever a row changes. Pass it back as `since`. */
  revision: number
  /** The price snapshot every row's `costUsd` is priced at. */
  pricesVersion: string
}

/** Shared state pushed to every browser. It only says that rows changed; the rows come from `list-sessions`. */
export interface SessionsSignal {
  revision: number
  pending: number
}

export const SESSIONS_STATE = 'sessions'

export function emptySessionsSignal(): SessionsSignal {
  return { revision: 0, pending: 0 }
}
