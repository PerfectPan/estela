import { LoadCancelledError, type TraceRefreshResult, type WatchedTarget } from '@rivus/estela-core'
import type { TraceFollowEvent, TraceFollowHandle, TraceFollowSource } from '@rivus/estela-rpc'
import { defaultWatch, SessionDirWatcher, type WatchFactory } from './directory-watcher.ts'

/** @internal */
export type { WatchFactory }

const DEFAULTS = {
  debounceMs: 250,
  minCooldownMs: 500,
  maxCooldownMs: 15_000,
  throttleFactor: 4,
  pollIntervalMs: 3_000,
  errorBackoffMs: 1_000,
} as const

/** Minimal `TraceStore` slice used by `SessionWatcher`. */
export interface WatchableTraceStore {
  refresh: (traceId: string, signal?: AbortSignal) => Promise<TraceRefreshResult>
  watchedTarget: (traceId: string) => Promise<WatchedTarget>
  isStale: (traceId: string) => Promise<boolean>
}

export interface SessionWatcherOptions {
  watch?: WatchFactory
  now?: () => number
  debounceMs?: number
  minCooldownMs?: number
  maxCooldownMs?: number
  throttleFactor?: number
  pollIntervalMs?: number
  errorBackoffMs?: number
}

export interface SessionWatcher extends TraceFollowSource {
  close: () => void
}

type WatcherConfig = Required<Omit<SessionWatcherOptions, 'watch'>> & { watchFn: WatchFactory }

class WatchEntry {
  readonly key: string
  readonly traceId: string
  readonly listeners = new Set<(event: TraceFollowEvent) => void>()

  private readonly store: WatchableTraceStore
  private readonly cfg: WatcherConfig
  private readonly onDispose: () => void
  private readonly dirs: SessionDirWatcher
  private holders = 0
  private currentRevision: number
  private lastReadMs = 0
  private lastFinishedAt = 0
  private consecutiveErrors = 0
  private hadError = false
  private dirty = false
  private stopped = false
  private inFlight: AbortController | undefined
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  private scheduledAt = 0

  constructor(
    store: WatchableTraceStore,
    cfg: WatcherConfig,
    target: WatchedTarget,
    traceId: string,
    onDispose: () => void,
  ) {
    this.store = store
    this.cfg = cfg
    this.onDispose = onDispose
    this.key = target.key
    this.traceId = traceId
    this.currentRevision = target.revision
    this.dirs = new SessionDirWatcher({
      targetPath: target.targetPath,
      watchFn: cfg.watchFn,
      pollIntervalMs: cfg.pollIntervalMs,
      onChange: () => this.scheduleRefresh(),
    })
    this.dirs.sync(target.files, target.unavailableLanes)
    // Catch writes that landed between the client's `get-trace-view` and `follow-trace`, or while paused.
    void this.store
      .isStale(traceId)
      .then(stale => {
        if (stale && !this.isStopped()) {
          this.scheduleRefresh(true)
        }
      })
      .catch(() => {})
  }

  get revision(): number {
    return this.currentRevision
  }

  private isStopped(): boolean {
    return this.stopped
  }

  private isDirty(): boolean {
    return this.dirty
  }

  private emit(event: TraceFollowEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer !== undefined) {
      clearTimeout(this.refreshTimer)
      this.refreshTimer = undefined
      this.scheduledAt = 0
    }
  }

  private adaptiveCooldown(): number {
    const scaled = Math.ceil(this.lastReadMs * this.cfg.throttleFactor)
    return Math.max(this.cfg.minCooldownMs, Math.min(this.cfg.maxCooldownMs, scaled))
  }

  private scheduleAt(delay: number): void {
    if (this.isStopped()) {
      return
    }
    const clamped = Math.max(0, delay)
    const targetAt = this.cfg.now() + clamped
    if (this.refreshTimer !== undefined && this.scheduledAt <= targetAt) {
      return
    }
    this.clearRefreshTimer()
    this.scheduledAt = targetAt
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      this.scheduledAt = 0
      void this.runRefresh()
    }, clamped)
    this.refreshTimer.unref()
  }

  private scheduleRefresh(immediate = false): void {
    if (this.isStopped()) {
      return
    }
    if (this.inFlight) {
      this.dirty = true
      return
    }
    const cooldown = this.adaptiveCooldown()
    const remaining = this.lastFinishedAt === 0 ? 0 : Math.max(0, this.lastFinishedAt + cooldown - this.cfg.now())
    const delay = immediate ? remaining : Math.max(this.cfg.debounceMs, remaining)
    this.scheduleAt(delay)
  }

  private async runRefresh(): Promise<void> {
    if (this.isStopped()) {
      return
    }
    this.dirty = false
    const controller = new AbortController()
    this.inFlight = controller
    try {
      const result = await this.store.refresh(this.traceId, controller.signal)
      if (this.isStopped() || controller.signal.aborted) {
        return
      }
      this.lastReadMs = result.readMs
      this.lastFinishedAt = this.cfg.now()
      this.consecutiveErrors = 0
      this.dirs.sync(result.watchedFiles, result.unavailableLanes)
      const { update } = result
      if (update.kind === 'append') {
        this.currentRevision = update.revision
        this.hadError = false
        this.emit({ kind: 'append', revision: update.revision, updatedAt: this.cfg.now(), delta: update.delta })
      } else if (update.kind === 'reset') {
        this.currentRevision = update.revision
        this.hadError = false
        this.emit({ kind: 'reset', revision: update.revision, updatedAt: this.cfg.now() })
      } else {
        const prevRevision = this.currentRevision
        this.currentRevision = update.revision
        if (update.revision > prevRevision) {
          this.hadError = false
          this.emit({ kind: 'reset', revision: update.revision, updatedAt: this.cfg.now() })
        } else if (this.hadError) {
          this.hadError = false
          this.emit({ kind: 'watching', revision: update.revision, updatedAt: this.cfg.now() })
        }
      }
    } catch (error) {
      if (this.isStopped() || controller.signal.aborted || error instanceof LoadCancelledError) {
        return
      }
      this.consecutiveErrors += 1
      this.hadError = true
      this.lastFinishedAt = this.cfg.now()
      const reason = error instanceof Error ? error.message : String(error)
      this.emit({ kind: 'error', revision: this.currentRevision, updatedAt: this.cfg.now(), reason })
      const base = Math.max(this.cfg.errorBackoffMs, this.adaptiveCooldown())
      const backoff = Math.min(this.cfg.maxCooldownMs, base * 2 ** Math.min(this.consecutiveErrors - 1, 4))
      this.scheduleAt(backoff)
    } finally {
      if (this.inFlight === controller) {
        this.inFlight = undefined
      }
      if (this.isDirty() && !this.isStopped()) {
        this.scheduleRefresh(true)
      }
    }
  }

  attach(subscriberTraceId: string): TraceFollowHandle {
    this.holders += 1
    let released = false
    const ownedListeners = new Set<(event: TraceFollowEvent) => void>()
    const readRevision = (): number => this.currentRevision
    return {
      get revision() {
        return readRevision()
      },
      onEvent: listener => {
        if (released || this.isStopped()) {
          return () => {}
        }
        const wrapped =
          subscriberTraceId === this.traceId
            ? listener
            : (event: TraceFollowEvent) => {
                listener(
                  event.kind === 'append' ? { ...event, delta: { ...event.delta, traceId: subscriberTraceId } } : event,
                )
              }
        ownedListeners.add(wrapped)
        this.listeners.add(wrapped)
        return () => {
          ownedListeners.delete(wrapped)
          this.listeners.delete(wrapped)
        }
      },
      release: () => {
        if (released) {
          return
        }
        released = true
        for (const listener of ownedListeners) {
          this.listeners.delete(listener)
        }
        ownedListeners.clear()
        this.holders -= 1
        if (this.holders <= 0) {
          this.teardown()
        }
      },
    }
  }

  teardown(): void {
    if (this.isStopped()) {
      return
    }
    this.stopped = true
    this.clearRefreshTimer()
    this.inFlight?.abort()
    this.inFlight = undefined
    this.dirs.close()
    this.listeners.clear()
    this.onDispose()
  }
}

/**
 * Watches the files of open followed sessions using non-recursive directory `fs.watch` handles
 * (covering atomic rewrites, SQLite WAL sidecars, and mid-session subagent files), throttles
 * re-reads adaptively against the previous read duration, enforces single-flight per session,
 * degrades to stat polling on `fs.watch` failure, and releases all resources when the last
 * follower leaves or `close()` runs.
 */
export function createSessionWatcher(store: WatchableTraceStore, options: SessionWatcherOptions = {}): SessionWatcher {
  const cfg: WatcherConfig = {
    ...DEFAULTS,
    ...options,
    watchFn: options.watch ?? defaultWatch,
    now: options.now ?? (() => Date.now()),
  }

  const entries = new Map<string, WatchEntry>()
  let closed = false
  const isClosed = (): boolean => closed

  return {
    async follow(traceId) {
      if (isClosed()) {
        throw new Error('session watcher is closed')
      }
      const target = await store.watchedTarget(traceId)
      if (isClosed()) {
        throw new Error('session watcher is closed')
      }
      let entry = entries.get(target.key)
      if (!entry) {
        entry = new WatchEntry(store, cfg, target, traceId, () => {
          if (entries.get(target.key) === entry) {
            entries.delete(target.key)
          }
        })
        entries.set(target.key, entry)
      }
      return entry.attach(traceId)
    },

    close() {
      closed = true
      for (const entry of entries.values()) {
        entry.teardown()
      }
    },
  }
}
