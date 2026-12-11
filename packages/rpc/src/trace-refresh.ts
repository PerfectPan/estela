import type { FittedView } from '@rivus/estela-kernel'
import type { LoadedTrace, LoadOpts, ResolvedSession } from './trace-store-types.ts'
import type { TraceCache, TraceEntry } from './trace-cache.ts'
import { fold, summaryOf } from '@rivus/estela-kernel'
import { unavailableLanesOf, watchedFilesOf } from './trace-cache.ts'
import {
  diffTraceView,
  type DiffViewSnapshot,
  type TraceRefreshResult,
  type TraceRefreshUpdate,
} from './trace-delta.ts'
import { LoadCancelledError } from './trace-loads.ts'

export function snapshotOf(entry: TraceEntry, view: FittedView): DiffViewSnapshot {
  return { view, prints: entry.prints, fullEvents: entry.trace.events, fullSession: entry.trace.session }
}

interface RefreshDeps {
  cache: TraceCache
  load: (session: ResolvedSession, opts: LoadOpts) => Promise<LoadedTrace>
  ensureView: (traceId: string, entry: TraceEntry) => FittedView
  peekNextRevision: () => number
  commit: (entry: TraceEntry) => number
}

/**
 * Runs live `TraceStore.refresh` reads against disk without letting an older refresh overwrite a
 * newer concurrent cold-load commit for the same cache key.
 */
export class TraceRefresher {
  private readonly deps: RefreshDeps
  private readonly active = new Map<string, Set<{ superseded: boolean }>>()

  constructor(deps: RefreshDeps) {
    this.deps = deps
  }

  /** Marks any in-flight refresh for `key` superseded when a newer snapshot commits for that key. */
  markSuperseded(key: string): void {
    const tokens = this.active.get(key)
    if (!tokens) {
      return
    }
    for (const token of tokens) {
      token.superseded = true
    }
  }

  private track(key: string): { token: { superseded: boolean }; release: () => void } {
    const token = { superseded: false }
    let set = this.active.get(key)
    if (!set) {
      set = new Set()
      this.active.set(key, set)
    }
    set.add(token)
    return {
      token,
      release: () => {
        set.delete(token)
        if (set.size === 0) {
          this.active.delete(key)
        }
      },
    }
  }

  private async loadRefresh(traceId: string, session: ResolvedSession, signal: AbortSignal): Promise<LoadedTrace> {
    try {
      const loaded = await this.deps.load(session, { signal, onProgress: () => {} })
      if (signal.aborted) {
        throw new LoadCancelledError(traceId)
      }
      return loaded
    } catch (error) {
      if (signal.aborted) {
        throw new LoadCancelledError(traceId)
      }
      throw error
    }
  }

  async refresh(traceId: string, session: ResolvedSession, signal?: AbortSignal): Promise<TraceRefreshResult> {
    const startedAt = Date.now()
    const activeSignal = signal ?? new AbortController().signal
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const prev = this.deps.cache.peek(session.key)
      const { token, release } = this.track(session.key)
      let nextEntry: TraceEntry
      try {
        const loaded = await this.loadRefresh(traceId, session, activeSignal)
        nextEntry = await this.deps.cache.of(session, loaded, 0)
        if (activeSignal.aborted) {
          throw new LoadCancelledError(traceId)
        }
      } finally {
        release()
      }
      if (token.superseded) {
        if (attempt === 0) {
          continue
        }
        const latest = this.deps.cache.peek(session.key)
        if (latest) {
          return {
            update: { kind: 'reset', revision: latest.revision },
            readMs: Math.max(0, Date.now() - startedAt),
            watchedFiles: watchedFilesOf(session.target.path, latest),
            unavailableLanes: unavailableLanesOf(latest),
          }
        }
      }
      const nextView = this.deps.ensureView(traceId, nextEntry)
      const nextSummary = summaryOf(fold(nextEntry.trace))
      const readMs = Math.max(0, Date.now() - startedAt)
      const watchedFiles = watchedFilesOf(session.target.path, nextEntry)
      const unavailableLanes = unavailableLanesOf(nextEntry)
      const baseRevision = prev?.revision ?? 0
      const update = diffTraceView(
        prev?.view ? snapshotOf(prev, prev.view) : undefined,
        snapshotOf(nextEntry, nextView),
        { traceId, baseRevision, nextRevision: this.deps.peekNextRevision(), summary: nextSummary },
      )
      if (update.kind === 'unchanged' && prev) {
        prev.stamps = nextEntry.stamps
        prev.watchStamps = nextEntry.watchStamps
        return { update, readMs, watchedFiles, unavailableLanes }
      }
      const revision = this.deps.commit(nextEntry)
      const committed: TraceRefreshUpdate =
        update.kind === 'append'
          ? { ...update, revision, delta: { ...update.delta, revision } }
          : { ...update, revision }
      return { update: committed, readMs, watchedFiles, unavailableLanes }
    }
    throw new Error(`refresh of ${traceId} exhausted concurrent retries`)
  }
}
