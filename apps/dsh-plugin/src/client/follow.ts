import type { ClientSessions, SessionBindingLike, SessionEventWindowLike } from './types.ts'

/**
 * Settle window past dsh's `LIVE_WRITE_BATCH_MAX_DELAY_MS` (200 ms in `dsh-session-persistence-jsonl`)
 * so durable events pushed on `/api/remote.mux` have flushed to disk before `session/open` stats them.
 * @internal
 */
export const DSH_FLUSH_SETTLE_MS = 260
/**
 * Single trailing retry delay if `session/open` saw the old stamp right after a durable event.
 * @internal
 */
export const TRAILING_RETRY_MS = 400
/**
 * Active-run-only tick for subagent log writes while the parent `eventSource` is quiet.
 * @internal
 */
export const SUBAGENT_TICK_MS = 2_500

const MIN_COOLDOWN_MS = 500
const MAX_COOLDOWN_MS = 15_000
const THROTTLE_FACTOR = 4

export interface SessionFollowerOptions {
  readonly settleMs?: number
  readonly trailingRetryMs?: number
  readonly subagentTickMs?: number
  readonly minCooldownMs?: number
  readonly maxCooldownMs?: number
  readonly throttleFactor?: number
  readonly now?: () => number
}

export interface SessionFollower {
  subscribe(onUpdate: () => void): () => void
  /** Marks a host refresh as in flight so ticks coalesce behind it and respect its post-refresh cooldown. */
  beginRefresh(): void
  /** Records the elapsed refresh duration and whether `session/open` observed a new stamp. */
  noteRefresh(durationMs: number, changed: boolean): void
  /** Balances `beginRefresh()` when a refresh exits with a non-no-log error. */
  cancelRefresh(): void
}

function safeCall<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}

function isDurableWindowChange(window: SessionEventWindowLike): boolean {
  switch (window.change.kind) {
    case 'prepend':
      return false
    case 'append':
      return window.change.entries.some(entry => entry.type === 'event')
    case 'settle-assistant':
      return true
    case 'replace':
      return window.entries.length > 0
  }
}

function lookupBinding(sessions: ClientSessions | undefined, sessionId: string): SessionBindingLike | undefined {
  if (!sessions) {
    return undefined
  }
  return safeCall(() => sessions.binding(sessionId))
}

/**
 * Subscribes to dsh's retained `SessionBinding` (`eventSource` + `session`) to drive live updates
 * in Estela View without custom WebSockets or idle polling. Every callback and disposer is wrapped
 * so no exception can ever escape into dsh.
 */
export function createSessionFollower(
  sessions: ClientSessions | undefined,
  sessionId: string,
  options: SessionFollowerOptions = {},
): SessionFollower | undefined {
  const binding = lookupBinding(sessions, sessionId)
  if (!binding) {
    return undefined
  }

  const settleMs = options.settleMs ?? DSH_FLUSH_SETTLE_MS
  const trailingRetryMs = options.trailingRetryMs ?? TRAILING_RETRY_MS
  const subagentTickMs = options.subagentTickMs ?? SUBAGENT_TICK_MS
  const minCooldownMs = options.minCooldownMs ?? MIN_COOLDOWN_MS
  const maxCooldownMs = options.maxCooldownMs ?? MAX_COOLDOWN_MS
  const throttleFactor = options.throttleFactor ?? THROTTLE_FACTOR
  const now = options.now ?? (() => Date.now())

  let activeListener: (() => void) | undefined
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let subagentTimer: ReturnType<typeof setInterval> | undefined
  let lastRefreshMs = 0
  let lastFinishedAt: number | undefined
  let lastDurableAt: number | undefined
  let lastEmitAt: number | undefined
  let inFlightRefreshes = 0
  let pendingAfterRefresh = false
  let pendingMinDelay = Number.POSITIVE_INFINITY
  let retryArmed = false

  function clearSettleTimer(): void {
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer)
      settleTimer = undefined
    }
  }

  function clearRetryTimer(): void {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
  }

  function clearSubagentTimer(): void {
    if (subagentTimer !== undefined) {
      clearInterval(subagentTimer)
      subagentTimer = undefined
    }
  }

  function adaptiveCooldown(): number {
    if (lastRefreshMs <= 0) {
      return 0
    }
    return Math.max(minCooldownMs, Math.min(maxCooldownMs, Math.ceil(lastRefreshMs * throttleFactor)))
  }

  function emitNow(): void {
    const listener = activeListener
    if (listener) {
      lastEmitAt = now()
      safeCall(listener)
    }
  }

  function schedule(minDelay: number): void {
    if (!activeListener) {
      return
    }
    if (inFlightRefreshes > 0) {
      pendingAfterRefresh = true
      pendingMinDelay = Math.min(pendingMinDelay, Math.max(0, minDelay))
      return
    }
    clearRetryTimer()
    const cooldown = adaptiveCooldown()
    const anchor =
      lastFinishedAt !== undefined && lastEmitAt !== undefined
        ? Math.max(lastFinishedAt, lastEmitAt)
        : (lastFinishedAt ?? lastEmitAt)
    const remaining = anchor === undefined ? 0 : Math.max(0, anchor + cooldown - now())
    const delay = Math.max(minDelay, remaining)
    if (settleTimer !== undefined) {
      return
    }
    if (delay === 0) {
      emitNow()
      return
    }
    settleTimer = setTimeout(() => {
      settleTimer = undefined
      emitNow()
    }, delay)
  }

  function drainPending(): boolean {
    if (!pendingAfterRefresh) {
      return false
    }
    const minDelay = Number.isFinite(pendingMinDelay) ? pendingMinDelay : 0
    pendingAfterRefresh = false
    pendingMinDelay = Number.POSITIVE_INFINITY
    schedule(minDelay)
    return true
  }

  function syncRunningTick(running: boolean): void {
    if (running && activeListener) {
      if (subagentTimer === undefined) {
        subagentTimer = setInterval(() => {
          schedule(0)
        }, subagentTickMs)
      }
    } else {
      clearSubagentTimer()
    }
  }

  return {
    subscribe(onUpdate) {
      activeListener = onUpdate
      lastDurableAt = undefined
      lastEmitAt = undefined
      pendingAfterRefresh = false
      pendingMinDelay = Number.POSITIVE_INFINITY
      retryArmed = false

      const initialEvents = safeCall(() => binding.eventSource.getSnapshot())
      let lastEventRev = initialEvents?.revision
      const initialSession = safeCall(() => binding.session.getSnapshot())
      let lastRunning = initialSession?.running ?? false
      let lastOpenState = initialSession?.openState

      syncRunningTick(lastRunning)

      const offEvents = safeCall(() =>
        binding.eventSource.subscribe(() => {
          const window = safeCall(() => binding.eventSource.getSnapshot())
          if (!window || window.revision === lastEventRev) {
            return
          }
          lastEventRev = window.revision
          if (isDurableWindowChange(window)) {
            lastDurableAt = now()
            retryArmed = false
            schedule(settleMs)
          }
        }),
      )

      const offSession = safeCall(() =>
        binding.session.subscribe(() => {
          const snap = safeCall(() => binding.session.getSnapshot())
          if (!snap) {
            return
          }
          syncRunningTick(snap.running)
          if (snap.running !== lastRunning) {
            const wasRunning = lastRunning
            lastRunning = snap.running
            if (wasRunning && !snap.running) {
              // Run ended and `session/flush` drained buffered writes to disk.
              lastDurableAt = now()
              retryArmed = false
              schedule(settleMs)
            }
          }
          if (snap.openState !== lastOpenState) {
            lastOpenState = snap.openState
            if (snap.openState === 'open') {
              schedule(settleMs)
            }
          }
        }),
      )

      let disposed = false
      return () => {
        if (disposed) {
          return
        }
        disposed = true
        if (activeListener === onUpdate) {
          activeListener = undefined
        }
        pendingAfterRefresh = false
        pendingMinDelay = Number.POSITIVE_INFINITY
        clearSettleTimer()
        clearRetryTimer()
        clearSubagentTimer()
        if (offEvents) {
          safeCall(offEvents)
        }
        if (offSession) {
          safeCall(offSession)
        }
      }
    },

    beginRefresh() {
      inFlightRefreshes += 1
      clearSettleTimer()
      clearRetryTimer()
    },

    noteRefresh(durationMs, changed) {
      if (inFlightRefreshes > 0) {
        inFlightRefreshes -= 1
      }
      const finishedAt = now()
      lastFinishedAt = finishedAt
      if (changed) {
        lastRefreshMs = Math.max(0, durationMs)
      }
      if (inFlightRefreshes > 0) {
        return
      }
      // If a durable notification landed within the settle window before the check started, its
      // 200 ms flush batch may still be pending even when an earlier write changed the stamp.
      const unsettled =
        lastDurableAt !== undefined && (lastEmitAt === undefined || lastEmitAt < lastDurableAt + settleMs)
      if (unsettled) {
        const remainingSettle = Math.max(0, lastDurableAt! + settleMs - finishedAt)
        pendingAfterRefresh = false
        pendingMinDelay = Number.POSITIVE_INFINITY
        schedule(remainingSettle)
        return
      }
      if (changed) {
        lastDurableAt = undefined
        retryArmed = false
        clearRetryTimer()
        drainPending()
        return
      }
      if (drainPending()) {
        return
      }
      if (lastDurableAt !== undefined && !retryArmed && activeListener) {
        lastDurableAt = undefined
        retryArmed = true
        clearRetryTimer()
        const delay = Math.max(trailingRetryMs, adaptiveCooldown())
        retryTimer = setTimeout(() => {
          retryTimer = undefined
          emitNow()
        }, delay)
      }
    },

    cancelRefresh() {
      if (inFlightRefreshes > 0) {
        inFlightRefreshes -= 1
      }
      if (inFlightRefreshes === 0) {
        drainPending()
      }
    },
  }
}
