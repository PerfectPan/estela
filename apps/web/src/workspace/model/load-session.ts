import type { SessionSummary } from '@rivus/agent-kit/transcript'
import type { EventDetail, LoadProgress, ReportTrace, TraceViewAppend, TraceViewResult } from '@rivus/estela-core'
import type { FollowTraceResult, LoadTraceResult, TraceFollowEvent } from '@rivus/estela-rpc'
import type { Trace } from '@rivus/estela-schema'
import { createSignal, onCleanup } from 'solid-js'
import { messageOf } from '@/lib/error-message.ts'
import { NoLogError, StaleError } from './load-errors.ts'
import { canFollow, createSessionFollow } from './session-follow.ts'

/** Must match `LOAD_PROGRESS_CHANNEL` in `@rivus/estela-rpc` (the web app imports only its types). */
const LOAD_PROGRESS_CHANNEL = 'load-progress'

/** A report holds the first events in full; any other event comes back as its view with `notInReport`. */
export type SessionEvent = EventDetail & { notInReport?: true }

export interface LoadedSession {
  traceId: string
  /** The view trace: strings capped, no originals. */
  trace: Trace
  summary: SessionSummary
  /** Incremented on initial load and full resets; preserved across verified tail-append deltas. */
  resetGen?: number
  /** One event in full with its original record: `get-event`, or the report's included events. */
  event: (id: string) => Promise<SessionEvent>
}

/** Reactive live-follow state and toggle exposed to the workspace toolbar and ledger. */
export interface FollowControl {
  /** Whether the active host supports live follow (false for static reports and snapshot-only hosts). */
  supported: () => boolean
  /** Whether live follow is currently enabled (starts true on hosts that support it). */
  following: () => boolean
  /** Non-blocking reason of the last transient refresh failure; cleared on the next update or pause. */
  error: () => string | undefined
  /** Pause or resume live follow. Resuming re-subscribes and catches up on missed writes. */
  setFollowing: (next: boolean) => void
  toggle: () => void
}

/** A load failure split like the CLI's `agent: <file>:<line>: <reason>` message. */
export interface LoadFailure {
  agent?: string
  file?: string
  line?: number
  reason: string
  /** The WebSocket closed: a closed DevFrame client never reconnects, so only a reload helps. */
  lost?: boolean
  /** The session has started but has not written a log on disk yet. */
  noLog?: boolean
}

type LoadState =
  | { status: 'loading'; bytesRead: number; totalBytes: number }
  | { status: 'ready'; session: LoadedSession }
  | { status: 'error'; failure: LoadFailure }

function parseFailure(message: string): LoadFailure {
  const match = /^([\w.-]+): (.+?):(\d+): (.+)$/s.exec(message)
  if (!match) {
    return { reason: message }
  }
  return { agent: match[1], file: match[2], line: Number(match[3]), reason: match[4]! }
}

function isCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'LoadCancelledError'
}

type ConnectionStatus = 'connecting' | 'connected' | 'unauthorized' | 'disconnected' | 'error'

/** The part of the DevFrame client the load flow uses, one typed method per call; tests pass a fake. */
export interface LoadClient {
  status: ConnectionStatus
  onStatus: (listener: (status: ConnectionStatus) => void) => () => void
  /** `load-trace` */
  loadTrace: (traceId: string) => Promise<LoadTraceResult>
  /** `get-trace-view` */
  traceView: (traceId: string) => Promise<TraceViewResult>
  /** Optional incremental pull used by embedded hosts (`WorkspaceSource.refresh`). */
  refreshView?: (current: TraceViewResult) => Promise<TraceViewResult | TraceViewAppend | undefined>
  /** `get-event`, optionally bound to the displayed snapshot revision so paused tabs cannot cross-read aliases. */
  event: (traceId: string, id: string, revision?: number) => Promise<EventDetail>
  subscribe: (channel: string, id: string) => AsyncIterable<LoadProgress> & { cancel: () => void }
  /** `follow-trace` (omitted by snapshot-only hosts and unit fakes that do not test follow). */
  followTrace?: (traceId: string) => Promise<FollowTraceResult>
  /** `trace-follow` stream subscription paired with `followTrace`. */
  subscribeFollow?: (channel: string, id: string) => AsyncIterable<TraceFollowEvent> & { cancel: () => void }
}

function lostFailure(): LoadFailure {
  return { reason: 'connection lost', lost: true }
}

export interface SessionLoadOptions {
  /**
   * When true (embedded host), a non-stale `event()` failure moves the load to its error state
   * with "Try again" so the user can reopen the session. Standalone pages keep `get-event` errors
   * inside the inspector and surface disconnects through their connection-lost banner.
   */
  failOnEventError?: boolean
}

/**
 * The workspace load and live-follow flow: `load-trace(traceId)` + `load-progress` + `get-trace-view(traceId)`,
 * then (when the host exposes `followTrace` / `subscribeFollow`) default-ON live follow via `createSessionFollow`.
 * Leaving the route cancels both streams so server watchers release immediately.
 */
export function createSessionLoad(
  traceId: string,
  connect: () => Promise<LoadClient>,
  options: SessionLoadOptions = {},
) {
  const [state, setState] = createSignal<LoadState>({ status: 'loading', bytesRead: 0, totalBytes: 0 })
  let reader: { cancel: () => void } | undefined
  let attempt = 0
  let snapshotSeq = 0
  let resetGen = 0
  /** Aborted by `onCleanup`: no state update or subscription may outlive the route. */
  const lifetime = new AbortController()
  let offStatus: (() => void) | undefined
  let reloadRef: () => void = () => {}
  let resetFollowRef: () => void = () => {}

  const isAborted = (): boolean => lifetime.signal.aborted
  const isCurrentSnapshot = (mine: number, seq: number): boolean =>
    mine === attempt && seq === snapshotSeq && !isAborted()

  function stopReader(): void {
    reader?.cancel()
    reader = undefined
  }

  function fail(failure: LoadFailure): void {
    snapshotSeq += 1
    stopReader()
    resetFollowRef()
    setState({ status: 'error', failure })
  }

  function makeSession(live: LoadClient, mine: number, view: TraceViewResult, currentResetGen: number): LoadedSession {
    const mySnapshot = ++snapshotSeq
    const resolvedTraceId = view.traceId || traceId
    // Standalone dev server binds `get-event` to the displayed revision; embedded hosts rotate `traceId` per stamp.
    const revision = live.refreshView === undefined ? view.revision : undefined
    return {
      traceId: resolvedTraceId,
      trace: view.trace,
      summary: view.summary,
      resetGen: currentResetGen,
      event: async id => {
        try {
          return await live.event(resolvedTraceId, id, revision)
        } catch (error) {
          if (isCurrentSnapshot(mine, mySnapshot)) {
            if (error instanceof StaleError) {
              reloadRef()
            } else if (options.failOnEventError) {
              fail(parseFailure(messageOf(error)))
            }
          }
          throw error
        }
      },
    }
  }

  const follow = createSessionFollow({
    traceId,
    isAlive: mine => mine === attempt && !isAborted(),
    onView: (live, mine, view, isReset) => {
      if (isReset) {
        resetGen += 1
      }
      setState({ status: 'ready', session: makeSession(live, mine, view, resetGen) })
    },
    onFatal: error => {
      fail(parseFailure(messageOf(error)))
    },
  })
  resetFollowRef = () => follow.reset()

  async function run(): Promise<void> {
    const mine = ++attempt
    snapshotSeq += 1
    stopReader()
    follow.reset()
    setState({ status: 'loading', bytesRead: 0, totalBytes: 0 })
    let client: LoadClient | undefined
    try {
      client = await connect()
      if (mine !== attempt || isAborted()) {
        return
      }
      follow.reset(client, mine)
      offStatus?.()
      offStatus = client.onStatus(status => {
        if ((status !== 'disconnected' && status !== 'error') || isAborted()) {
          return
        }
        if (state().status === 'loading') {
          fail(lostFailure())
        } else if (state().status === 'ready') {
          follow.stop()
        }
      })
      if (client.status === 'disconnected' || client.status === 'error') {
        return fail(lostFailure())
      }
      const started = await client.loadTrace(traceId)
      // After the check above, TypeScript narrows `lifetime.signal.aborted` to false and keeps that
      // across awaits, though `onCleanup` can abort during them: `throwIfAborted` reads the live value.
      if (mine !== attempt) {
        return
      }
      lifetime.signal.throwIfAborted()
      const stream = client.subscribe(LOAD_PROGRESS_CHANNEL, started.loadId)
      reader = stream
      setState({ status: 'loading', bytesRead: 0, totalBytes: started.totalBytes })
      void (async () => {
        for await (const chunk of stream) {
          if (mine !== attempt || isAborted()) {
            break
          }
          setState(current => (current.status === 'loading' ? { status: 'loading', ...chunk } : current))
        }
      })().catch(() => {
        // The stream ends with the load's error; `get-trace-view` reports it.
      })
      const view = await client.traceView(traceId)
      lifetime.signal.throwIfAborted()
      if (mine !== attempt || state().status === 'error') {
        return
      }
      resetGen += 1
      setState({ status: 'ready', session: makeSession(client, mine, view, resetGen) })
      follow.attachReady(client, mine, view)
    } catch (error) {
      if (mine !== attempt || isAborted() || isCancelled(error) || state().status === 'error') {
        return
      }
      if (error instanceof NoLogError) {
        fail({ reason: error.message, noLog: true })
        if (client && canFollow(client)) {
          void follow.watchNoLog(client, mine)
        }
        return
      }
      if (client && (client.status === 'disconnected' || client.status === 'error')) {
        return fail(lostFailure())
      }
      fail(parseFailure(messageOf(error)))
    }
  }

  reloadRef = () => {
    void run()
  }
  void run()

  onCleanup(() => {
    lifetime.abort()
    attempt += 1
    stopReader()
    follow.stop()
    offStatus?.()
  })

  return { state, retry: () => void run(), follow: follow.control }
}

/** Report mode: the baked `report-trace` is the whole session; nothing is loaded. */
export function reportSession(report: ReportTrace): LoadedSession {
  const full = new Map(report.events.map(event => [event.id, event]))
  const view = new Map(report.trace.events.map(event => [event.id, event]))
  return {
    traceId: '',
    trace: report.trace,
    summary: report.summary,
    event: async id => {
      const found = full.get(id)
      if (found) {
        return found
      }
      const shown = view.get(id)
      if (!shown) {
        throw new Error(`unknown event ${id}`)
      }
      return { ...shown, notInReport: true }
    },
  }
}
