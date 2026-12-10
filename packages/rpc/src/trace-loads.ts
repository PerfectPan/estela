import type { SessionFs } from '@rivus/estela-kernel'
import type { TraceCache, TraceEntry } from './trace-cache.ts'
import type { LoadedTrace, LoadHandle, LoadOpts, LoadProgress, ResolvedSession } from './trace-store-types.ts'
import { stampsMatch } from './source-check.ts'

/** What a hold needs. It does not reach the loaded trace, so an evicted trace can be collected. */
interface HoldState {
  controller: AbortController
  holders: number
  settled: boolean
  progress: LoadProgress
  listeners: Set<(progress: LoadProgress) => void>
}

interface Pending {
  state: HoldState
  promise: Promise<TraceEntry>
}

export class LoadCancelledError extends Error {
  constructor(traceId: string) {
    super(`load of ${traceId} was cancelled`)
    this.name = 'LoadCancelledError'
  }
}

export class SnapshotChangedError extends Error {
  constructor(traceId: string, message?: string) {
    super(message ?? `snapshot of ${traceId} changed`)
    this.name = 'SnapshotChangedError'
  }
}

interface TraceLoadsDeps {
  fs: SessionFs
  cache: TraceCache
  load: (session: ResolvedSession, opts: LoadOpts) => Promise<LoadedTrace>
  commit: (entry: TraceEntry) => number
  scrub: (error: unknown) => Error
}

function cachedHandle(total: number): LoadHandle {
  const progress = { bytesRead: total, totalBytes: total }
  return {
    cached: true,
    progress: () => progress,
    onProgress: () => () => {},
    done: Promise.resolve(),
    release: () => {},
  }
}

/**
 * Coalesces in-flight session loads per `session.key`, fans out progress to every holder,
 * and aborts an unfinished load when its last holder releases.
 */
export class TraceLoads {
  private readonly deps: TraceLoadsDeps
  private readonly pending = new Map<string, Pending>()

  constructor(deps: TraceLoadsDeps) {
    this.deps = deps
  }

  private async totalBytes(session: ResolvedSession): Promise<number> {
    const info = await this.deps.fs.stat(session.target.path, { followSymlinks: true })
    return info?.size ?? 0
  }

  private activePending(key: string): Pending | undefined {
    const pending = this.pending.get(key)
    return pending && !pending.state.controller.signal.aborted ? pending : undefined
  }

  /** `current` is checked before a new load starts, so a superseded `open` never starts one. */
  async hold(traceId: string, session: ResolvedSession, current: () => boolean = () => true): Promise<LoadHandle> {
    if (this.deps.cache.get(session.key)) {
      return cachedHandle(await this.totalBytes(session))
    }
    let pending = this.activePending(session.key)
    if (!pending) {
      const total = await this.totalBytes(session)
      if (this.deps.cache.get(session.key)) {
        return cachedHandle(total)
      }
      pending = this.activePending(session.key)
      if (!pending) {
        if (!current()) {
          throw new LoadCancelledError(traceId)
        }
        pending = this.start(traceId, session, total)
      }
    }
    const state = pending.state
    state.holders += 1
    let released = false
    const done = pending.promise.then(() => undefined)
    // Marked handled: a released holder may never await it.
    done.catch(() => {})
    return {
      cached: false,
      progress: () => state.progress,
      onProgress: listener => {
        if (state.settled) {
          return () => {}
        }
        state.listeners.add(listener)
        return () => state.listeners.delete(listener)
      },
      done,
      release: () => {
        if (released) {
          return
        }
        released = true
        state.holders -= 1
        if (state.holders <= 0 && !state.settled) {
          state.controller.abort(new LoadCancelledError(traceId))
        }
      },
    }
  }

  private start(traceId: string, session: ResolvedSession, totalBytes: number): Pending {
    const state: HoldState = {
      controller: new AbortController(),
      holders: 0,
      settled: false,
      progress: { bytesRead: 0, totalBytes },
      listeners: new Set(),
    }
    const onProgress = (bytes: number): void => {
      state.progress = { bytesRead: totalBytes > 0 ? Math.min(bytes, totalBytes) : bytes, totalBytes }
      for (const listener of state.listeners) {
        listener(state.progress)
      }
    }
    const promise = (async () => {
      try {
        const loaded = await this.deps.load(session, { signal: state.controller.signal, onProgress })
        state.controller.signal.throwIfAborted()
        const entry = await this.deps.cache.of(session, loaded, 0)
        state.controller.signal.throwIfAborted()
        if (
          session.expect
          && !(await stampsMatch(this.deps.fs, session.target.path, session.expect, session.expectFiles))
        ) {
          throw new SnapshotChangedError(traceId)
        }
        state.controller.signal.throwIfAborted()
        this.deps.commit(entry)
        onProgress(totalBytes)
        return entry
      } catch (error) {
        if (state.controller.signal.aborted) {
          throw new LoadCancelledError(traceId)
        }
        if (
          !(error instanceof SnapshotChangedError)
          && session.expect
          && !(await stampsMatch(this.deps.fs, session.target.path, session.expect, session.expectFiles))
        ) {
          throw new SnapshotChangedError(traceId)
        }
        throw this.deps.scrub(error)
      } finally {
        state.settled = true
        state.listeners.clear()
        if (this.pending.get(session.key)?.state === state) {
          this.pending.delete(session.key)
        }
      }
    })()
    promise.catch(() => {})
    const pending = { state, promise }
    if (!state.settled) {
      this.pending.set(session.key, pending)
    }
    return pending
  }
}
