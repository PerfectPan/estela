import type { TraceFollowEvent, TraceViewAppend, TraceViewResult } from '@rivus/estela-rpc'
import { createSignal } from 'solid-js'
import { messageOf } from '@/lib/error-message.ts'
import { NoLogError } from './load-errors.ts'
import type { FollowControl, LoadClient } from './load-session.ts'

/** Must match `TRACE_FOLLOW_CHANNEL` in `@rivus/estela-rpc` (the web app imports only its types). */
const TRACE_FOLLOW_CHANNEL = 'trace-follow'

function isCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'LoadCancelledError'
}

/** Narrowing of the known `TraceViewResult | TraceViewAppend` union returned by `refreshView`. */
function isAppendDelta(value: TraceViewResult | TraceViewAppend): value is TraceViewAppend {
  return 'baseRevision' in value
}

/** Local equivalent of `applyTraceDelta` in `@rivus/estela-rpc` (the web app imports only RPC types). */
function applyTraceAppend(current: TraceViewResult, delta: TraceViewAppend): TraceViewResult {
  return {
    traceId: delta.traceId || current.traceId,
    trace: {
      ...current.trace,
      session: delta.session,
      agents: delta.agents,
      skipped: delta.skipped,
      sourceFiles: delta.sourceFiles,
      view: delta.view,
      events: [...current.trace.events, ...delta.events],
    },
    summary: delta.summary,
    bytes: delta.bytes,
    revision: delta.revision,
  }
}

export function canFollow(client: LoadClient): boolean {
  return client.followTrace !== undefined && client.subscribeFollow !== undefined
}

export interface SessionFollowHost {
  traceId: string
  isAlive: (attempt: number) => boolean
  onView: (client: LoadClient, attempt: number, view: TraceViewResult) => void
  onFatal: (error: unknown) => void
}

/**
 * Live-follow state machine owned by `createSessionLoad`: manages the `follow-trace` stream,
 * applies matching `append` deltas in place, coalesces single-flight `get-trace-view` / `refreshView`
 * pulls on `reset` or revision gaps, keeps the last good view on transient errors, and handles
 * Pause/Resume as well as `NoLogError` → ready recovery.
 */
export function createSessionFollow(host: SessionFollowHost) {
  const [supported, setSupported] = createSignal(false)
  const [following, setFollowingSignal] = createSignal(true)
  const [error, setError] = createSignal<string | undefined>(undefined)

  let stream: { cancel: () => void } | undefined
  let gen = 0
  let liveClient: LoadClient | undefined
  let activeAttempt = 0
  let currentView: TraceViewResult | undefined
  let currentRevision = 0
  let pullInFlight = false
  let pendingPull = false
  let pendingRevision = 0

  const hasPendingPull = (): boolean => pendingPull

  function stopStream(): void {
    stream?.cancel()
    stream = undefined
  }

  function stop(): void {
    gen += 1
    stopStream()
    pendingPull = false
    setError(undefined)
  }

  function reset(client?: LoadClient, attempt = 0): void {
    stop()
    liveClient = client
    activeAttempt = attempt
    currentView = undefined
    currentRevision = 0
    if (client) {
      setSupported(canFollow(client))
    }
  }

  function commit(client: LoadClient, attempt: number, view: TraceViewResult, fallbackRevision = 0): void {
    currentView = view
    currentRevision = Math.max(currentRevision, view.revision ?? fallbackRevision)
    setError(undefined)
    host.onView(client, attempt, view)
  }

  function isActive(attempt: number, myGen: number): boolean {
    return myGen === gen && host.isAlive(attempt) && following()
  }

  function recordTransientError(client: LoadClient, attempt: number, myGen: number, caught: unknown): void {
    if (!isActive(attempt, myGen) || isCancelled(caught)) {
      return
    }
    if (client.status === 'disconnected' || client.status === 'error') {
      return
    }
    setError(messageOf(caught))
  }

  async function pullView(client: LoadClient, attempt: number, myGen: number, targetRevision: number): Promise<void> {
    if (pullInFlight) {
      pendingPull = true
      pendingRevision = Math.max(pendingRevision, targetRevision)
      return
    }
    pullInFlight = true
    let wanted = targetRevision
    try {
      while (true) {
        pendingPull = false
        const base = currentView
        if (!base) {
          return
        }
        const targetId = base.traceId || host.traceId
        const result = client.refreshView ? await client.refreshView(base) : await client.traceView(targetId)
        if (!isActive(attempt, myGen)) {
          return
        }
        if (result === undefined) {
          currentRevision = Math.max(currentRevision, wanted)
          setError(undefined)
        } else {
          const next = isAppendDelta(result) ? applyTraceAppend(base, result) : result
          commit(client, attempt, next, wanted)
        }
        if (!hasPendingPull() || (client.refreshView === undefined && pendingRevision <= currentRevision)) {
          break
        }
        wanted = pendingRevision
      }
    } catch (caught) {
      pendingPull = false
      recordTransientError(client, attempt, myGen, caught)
    } finally {
      pullInFlight = false
    }
  }

  function handleEvent(client: LoadClient, attempt: number, myGen: number, event: TraceFollowEvent): void {
    switch (event.kind) {
      case 'watching':
        setError(undefined)
        if (event.revision > currentRevision) {
          void pullView(client, attempt, myGen, event.revision)
        }
        break
      case 'append':
        setError(undefined)
        if (!pullInFlight && currentView && event.delta.baseRevision === currentRevision) {
          commit(client, attempt, applyTraceAppend(currentView, event.delta), event.revision)
        } else if (event.revision > currentRevision) {
          void pullView(client, attempt, myGen, event.revision)
        }
        break
      case 'reset':
        setError(undefined)
        if (event.revision > currentRevision || client.refreshView !== undefined) {
          void pullView(client, attempt, myGen, event.revision)
        }
        break
      case 'error':
        setError(event.reason)
        break
    }
  }

  async function start(client: LoadClient, attempt: number, opts: { catchUp: boolean }): Promise<void> {
    if (!client.followTrace || !client.subscribeFollow) {
      return
    }
    const myGen = ++gen
    stopStream()
    pendingPull = false
    const targetId = currentView?.traceId || host.traceId
    try {
      const started = await client.followTrace(targetId)
      if (!isActive(attempt, myGen)) {
        return
      }
      const nextStream = client.subscribeFollow(TRACE_FOLLOW_CHANNEL, started.followId)
      stream = nextStream
      if (started.revision > currentRevision || (opts.catchUp && client.refreshView !== undefined)) {
        void pullView(client, attempt, myGen, Math.max(started.revision, currentRevision + 1))
      }
      for await (const event of nextStream) {
        if (!isActive(attempt, myGen)) {
          break
        }
        handleEvent(client, attempt, myGen, event)
      }
    } catch (caught) {
      recordTransientError(client, attempt, myGen, caught)
    }
  }

  function attachReady(client: LoadClient, attempt: number, view: TraceViewResult): void {
    liveClient = client
    activeAttempt = attempt
    setSupported(canFollow(client))
    currentView = view
    currentRevision = view.revision ?? 0
    setError(undefined)
    if (canFollow(client) && following()) {
      void start(client, attempt, { catchUp: false })
    }
  }

  /** Keep watching while in `NoLogError` so the first durable write transitions straight to ready without flashing. */
  async function watchNoLog(client: LoadClient, attempt: number): Promise<void> {
    if (!client.followTrace || !client.subscribeFollow || !following()) {
      return
    }
    liveClient = client
    activeAttempt = attempt
    setSupported(true)
    const myGen = ++gen
    stopStream()
    let probing = false
    let pendingProbe = false
    const hasPendingProbe = (): boolean => pendingProbe
    const probe = async (): Promise<void> => {
      if (probing) {
        pendingProbe = true
        return
      }
      probing = true
      try {
        while (true) {
          pendingProbe = false
          try {
            const view = await client.traceView(host.traceId)
            if (myGen !== gen || !host.isAlive(attempt)) {
              return
            }
            stopStream()
            currentRevision = view.revision ?? 0
            commit(client, attempt, view, currentRevision)
            if (following()) {
              void start(client, attempt, { catchUp: false })
            }
            return
          } catch (caught) {
            if (myGen !== gen || !host.isAlive(attempt) || isCancelled(caught)) {
              return
            }
            if (caught instanceof NoLogError) {
              if (!hasPendingProbe()) {
                return
              }
              continue
            }
            host.onFatal(caught)
            return
          }
        }
      } finally {
        probing = false
      }
    }

    try {
      const started = await client.followTrace(host.traceId)
      if (myGen !== gen || !host.isAlive(attempt)) {
        return
      }
      const nextStream = client.subscribeFollow(TRACE_FOLLOW_CHANNEL, started.followId)
      stream = nextStream
      for await (const event of nextStream) {
        if (myGen !== gen || !host.isAlive(attempt)) {
          break
        }
        if (event.kind === 'append' || event.kind === 'reset') {
          void probe()
        }
      }
    } catch {
      // Stay on the no-log panel; the user can still retry manually.
    }
  }

  function setFollowing(next: boolean): void {
    if (next === following()) {
      return
    }
    setFollowingSignal(next)
    setError(undefined)
    if (!next) {
      stop()
      return
    }
    if (
      currentView
      && liveClient
      && canFollow(liveClient)
      && liveClient.status !== 'disconnected'
      && liveClient.status !== 'error'
    ) {
      void start(liveClient, activeAttempt, { catchUp: true })
    }
  }

  const control: FollowControl = {
    supported,
    following,
    error,
    setFollowing,
    toggle: () => setFollowing(!following()),
  }

  return { control, reset, stop, attachReady, watchNoLog }
}
