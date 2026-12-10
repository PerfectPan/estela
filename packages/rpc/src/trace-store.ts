import type { ReconstructResult, Trace, TraceEvent } from '@rivus/estela-schema'
import type { FittedView } from '@rivus/estela-kernel'
import type { FileStamp } from './source-check.ts'
import type {
  EventDetail,
  EventRead,
  LoadedEvents,
  LoadedTrace,
  LoadHandle,
  LoadOpts,
  LoadProgress,
  ResolvedSession,
  TraceRedaction,
  TraceStoreDeps,
  TraceViewResult,
  WatchedTarget,
} from './trace-store-types.ts'
import { VIEW_BYTES } from './trace-store-types.ts'
import { fitView, fold, reconstruct, summaryOf } from '@rivus/estela-kernel'
import { TraceCache, watchedFilesOf, type TraceEntry } from './trace-cache.ts'
import {
  diffTraceView,
  viewAppendSince,
  type TraceRefreshResult,
  type TraceRefreshUpdate,
  type TraceViewAppend,
} from './trace-delta.ts'
import { LoadCancelledError, SnapshotChangedError, TraceLoads } from './trace-loads.ts'
import { checkedOriginal, stampMatches } from './source-check.ts'
import { TraceIdMaps, type TraceIds } from './trace-ids.ts'
import { canonicalRecord, compressedRecord, reloadOnce, reloadShared } from './original-reload.ts'

export type {
  EventDetail,
  EventRead,
  FileStamp,
  LoadedEvents,
  LoadedTrace,
  LoadHandle,
  LoadOpts,
  LoadProgress,
  ResolvedSession,
  TraceRedaction,
  TraceRefreshResult,
  TraceRefreshUpdate,
  TraceStoreDeps,
  TraceViewAppend,
  TraceViewResult,
  WatchedTarget,
}
export { LoadCancelledError, SnapshotChangedError, VIEW_BYTES }

export const CURRENT_TRACE_ID = 'current' // Trace id of the launch session.
const READ_BATCH = 32 // Concurrent source-pointer reads in `withEvents`.

/**
 * Server side of `get-trace-view`, `get-event`, and `reconstruct`: resolves
 * trace ids, shares in-flight loads, keeps the last 3 traces without originals, and
 * reads originals back from source pointers on demand. With a redaction, every event and lane id it sends that
 * redaction would change is an alias (`TraceIds`), and `get-event` and `reconstruct` take that alias back.
 */
export class TraceStore {
  private readonly deps: TraceStoreDeps
  /** The last traces loaded, without originals. */
  private readonly cache: TraceCache
  /** The aliases of each loaded trace: the store's own, and those of any redaction a caller names. */
  private readonly ids = new TraceIdMaps()
  /**
   * Each trace a caller kept whole, by event id, for `fromLoaded`. Keyed by the trace object and read as it was
   * the first time: a caller holds one snapshot for a whole report and does not replace `events` on it.
   */
  private readonly indexOf = new WeakMap<Trace, Map<string, TraceEvent>>()
  private readonly loads: TraceLoads
  /** Monotonic revision per session key, surviving cache eviction so live followers detect every change. */
  private readonly revisions = new Map<string, number>()
  private readonly owners = new WeakMap<object, { key: string; handle: LoadHandle }>()
  /** Latest `open` per owner, counted before any await, so a slower earlier open cannot win. */
  private readonly generations = new WeakMap<object, number>()

  constructor(deps: TraceStoreDeps) {
    this.deps = deps
    this.cache = new TraceCache(deps.fs)
    this.loads = new TraceLoads({
      fs: deps.fs,
      cache: this.cache,
      load: deps.load,
      bumpRevision: key => this.bumpRevision(key),
      scrub: error => this.scrub(error),
    })
  }

  /** Keys of cached traces, least recently used first. */
  cachedKeys(): string[] {
    return this.cache.cachedKeys()
  }

  private bumpRevision(key: string): number {
    const next = (this.revisions.get(key) ?? 0) + 1
    this.revisions.set(key, next)
    return next
  }

  private ensureView(traceId: string, entry: TraceEntry): FittedView {
    if (!entry.view) {
      // Ids are shown before the text is redacted, since a shown id must come from the recorded one.
      const ids = this.ids.of(entry.trace, this.deps.redact)
      entry.view = fitView(this.show(ids?.shown(entry.trace) ?? entry.trace), {
        maxString: this.deps.maxString,
        maxBytes: VIEW_BYTES,
      })
      if (entry.view.trace.view?.withinBudget === false) {
        this.deps.log?.(
          `view of ${traceId} is ${entry.view.bytes} bytes at the 256-character floor, over the ${VIEW_BYTES}-byte budget`,
        )
      }
    }
    return entry.view
  }

  /** Put an already loaded trace in the cache (the shell loads the launch session before listening). */
  async seed(session: ResolvedSession, loaded: LoadedTrace): Promise<void> {
    this.cache.add(await this.cache.of(session, loaded, this.bumpRevision(session.key)))
  }

  /**
   * Start or join the load of `traceId`. With an `owner` (one browser connection),
   * a new `open` supersedes that owner's previous one: its hold is released,
   * which aborts the old load when nobody else holds it.
   */
  async open(traceId: string, owner?: object): Promise<LoadHandle> {
    const generation = owner ? (this.generations.get(owner) ?? 0) + 1 : 0
    if (owner) {
      this.generations.set(owner, generation)
    }
    const current = (): boolean => !owner || this.generations.get(owner) === generation
    return this.guard(async () => {
      const session = await this.resolveOrThrow(traceId)
      const handle = await this.loads.hold(traceId, session, current)
      if (owner) {
        if (!current()) {
          // A later `open` from this connection started while this one waited.
          handle.release()
          throw new LoadCancelledError(traceId)
        }
        this.owners.get(owner)?.handle.release()
        this.owners.set(owner, { key: session.key, handle })
        const forget = (): void => {
          if (this.owners.get(owner)?.handle === handle) {
            this.owners.delete(owner)
          }
        }
        handle.done.then(forget, forget)
      }
      return handle
    })
  }

  /**
   * `owner` is the calling connection. Its reads ride on its own `open` of the
   * same session, so its supersede or cancel also ends them. Any other caller
   * (another tab, MCP) takes its own hold.
   */
  async view(traceId: string, owner?: object): Promise<TraceViewResult> {
    return this.guard(async () => {
      const entry = await this.entryFor(traceId, owner)
      const fitted = this.ensureView(traceId, entry)
      return {
        traceId,
        trace: fitted.trace,
        summary: summaryOf(fold(entry.trace)),
        bytes: fitted.bytes,
        revision: entry.revision,
      }
    })
  }

  /** Like `view(traceId)`, returning a compact `TraceViewAppend` delta when `sinceTraceId` is still cached. */
  async viewSince(traceId: string, sinceTraceId: string, owner?: object): Promise<TraceViewResult | TraceViewAppend> {
    return this.guard(async () => {
      const entry = await this.entryFor(traceId, owner)
      const fitted = this.ensureView(traceId, entry)
      const summary = summaryOf(fold(entry.trace))
      const prevSession = await this.deps.resolve(sinceTraceId)
      const prev = prevSession ? this.cache.peek(prevSession.key) : undefined
      const delta = prev?.view
        ? viewAppendSince(
            { view: prev.view, prints: prev.prints },
            { view: fitted, prints: entry.prints },
            { traceId, baseRevision: prev.revision, nextRevision: prev.revision + 1, summary },
          )
        : undefined
      return delta ?? { traceId, trace: fitted.trace, summary, bytes: fitted.bytes, revision: entry.revision }
    })
  }

  /**
   * Reloads `traceId` from disk without disturbing the cached snapshot on failure, computes whether
   * the view stayed unchanged, strictly tail-appended (`append`), or needs a full pull (`reset`),
   * and atomically swaps the cache entry when changed.
   */
  async refresh(traceId: string, signal?: AbortSignal): Promise<TraceRefreshResult> {
    return this.guard(async () => {
      const session = await this.resolveOrThrow(traceId)
      const prev = this.cache.peek(session.key)
      const startedAt = Date.now()
      const activeSignal = signal ?? new AbortController().signal
      const loaded = await this.loadRefresh(traceId, session, activeSignal)
      const baseRevision = prev?.revision ?? this.revisions.get(session.key) ?? 0
      const nextRevision = baseRevision + 1
      const nextEntry = await this.stampRefresh(traceId, session, loaded, nextRevision, activeSignal)
      const nextView = this.ensureView(traceId, nextEntry)
      const nextSummary = summaryOf(fold(nextEntry.trace))
      const readMs = Math.max(0, Date.now() - startedAt)
      const watchedFiles = watchedFilesOf(session.target.path, nextEntry)
      const update = diffTraceView(
        prev?.view ? { view: prev.view, prints: prev.prints } : undefined,
        { view: nextView, prints: nextEntry.prints },
        { traceId, baseRevision, nextRevision, summary: nextSummary },
      )
      if (update.kind === 'unchanged' && prev) {
        prev.stamps = nextEntry.stamps
        return { update, readMs, watchedFiles }
      }
      this.revisions.set(session.key, update.revision)
      this.cache.add(nextEntry)
      return { update, readMs, watchedFiles }
    })
  }

  /** Resolved session paths and latest revision for a file watcher. */
  async watchedTarget(traceId: string): Promise<WatchedTarget> {
    return this.guard(async () => {
      const session = await this.resolveOrThrow(traceId)
      const entry = this.cache.peek(session.key)
      return {
        key: session.key,
        targetPath: session.target.path,
        agent: session.target.agent ?? entry?.trace.agent,
        files: watchedFilesOf(session.target.path, entry),
        revision: entry?.revision ?? this.revisions.get(session.key) ?? 0,
      }
    })
  }

  /** True when any file stamped on the cached trace has changed size or mtime on disk. */
  async isStale(traceId: string): Promise<boolean> {
    const session = await this.deps.resolve(traceId)
    const entry = session ? this.cache.peek(session.key) : undefined
    if (!entry || entry.stamps.size === 0) {
      return false
    }
    for (const [file, stamp] of entry.stamps) {
      if (!(await stampMatches(this.deps.fs, file, stamp))) {
        return true
      }
    }
    return false
  }

  /**
   * The full event `id` names (an id as recorded, or an alias), with `original` read back from its source
   * pointer (or `originalUnavailable`). Ids are resolved here once and shown here once, by the aliases of
   * `read.redact` when the caller names one and else of the store's own redaction.
   */
  async event(traceId: string, id: string, read: EventRead = {}): Promise<EventDetail> {
    return this.guard(async () => {
      const entry = await this.entryFor(traceId, read.owner)
      const ids = this.ids.of(entry.trace, read.redact ?? this.deps.redact)
      return this.shown(await this.detail(traceId, entry, id, ids), ids)
    })
  }

  /**
   * `run` reads one loaded trace, as a report does: `loaded.trace` is that trace as cached (no originals), and
   * `loaded.read` the full events of the ids it names, as recorded, not shown. The caller builds its view from
   * `loaded.trace`, so view and events are one snapshot, whatever else is loaded meanwhile. Source pointers
   * are read a few at a time; a canonical file is reloaded once, a compressed log decompressed once. Errors
   * leave redacted like every other read.
   */
  async withEvents<T>(traceId: string, run: (loaded: LoadedEvents) => Promise<T>, owner?: object): Promise<T> {
    const entry = await this.guard(() => this.entryFor(traceId, owner))
    entry.pinned += 1
    try {
      // Started on the first compressed read, not before `run`: one decompression serves every batch,
      // and a failed reload falls back to per-event reads instead of failing the whole report.
      const reload = reloadOnce(() => this.guard(() => reloadShared(entry, () => this.loadAgain(entry))))
      const whole = (id: string): Promise<EventDetail> =>
        this.guard(async () => this.detail(traceId, entry, id, undefined))
      const one = async (id: string, trace: Trace | undefined): Promise<EventDetail> =>
        trace === undefined ? whole(id) : this.guard(async () => this.compressedDetail(entry, trace, id, traceId))
      const read = async (ids: readonly string[]): Promise<EventDetail[]> => {
        if (entry.canonical) {
          return Promise.all(ids.map(whole))
        }
        const trace = entry.compressed ? await reload() : undefined
        const out: EventDetail[] = []
        for (let start = 0; start < ids.length; start += READ_BATCH) {
          out.push(...(await Promise.all(ids.slice(start, start + READ_BATCH).map(id => one(id, trace)))))
        }
        return out
      }
      return await run({ trace: entry.trace, read, ...this.viewLimits() })
    } finally {
      entry.pinned -= 1
      if (entry.pinned === 0) {
        entry.reload = undefined
        if (entry.detached) {
          entry.evicted.abort()
        }
      }
    }
  }

  /** Ids in and out like `get-event`: they come from the log and may carry the paths and tokens it holds. */
  async reconstruct(traceId: string, eventId: string, owner?: object): Promise<ReconstructResult> {
    return this.guard(async () => {
      const entry = await this.entryFor(traceId, owner)
      const ids = this.ids.of(entry.trace, this.deps.redact)
      const recorded = this.recorded(eventId, ids)
      if (recorded === undefined) {
        // Not handed to the kernel as written: it would find a recorded id of that text.
        return this.show({ eventId, visibleIds: [], unavailable: ['event'], completeness: 'unavailable' })
      }
      const surface = reconstruct(entry.trace, recorded)
      return this.show(ids?.surface(surface) ?? surface)
    })
  }

  /**
   * The events `ids` name, as recorded, with their originals from `loaded`: a trace the caller loaded and kept
   * whole, as `build` does, so no file is read again; not shown. The source is not checked, as `get-event` does.
   */
  fromLoaded(loaded: Trace, ids: readonly string[]): EventDetail[] {
    if (!this.indexOf.get(loaded)) {
      this.indexOf.set(loaded, new Map(loaded.events.map(event => [event.id, event])))
    }
    return ids.map(id => {
      const event = this.indexOf.get(loaded)!.get(id)
      if (!event) {
        throw new Error(this.show(`no event ${id}`))
      }
      return event
    })
  }

  /**
   * Runs `read` over the loaded trace of `traceId` (originals dropped), through its own hold like an MCP read.
   * What `read` returns is not shown: the caller shows it. Errors leave redacted like every other read.
   */
  async withTrace<T>(traceId: string, read: (trace: Trace) => T): Promise<T> {
    return this.guard(async () => read((await this.entryFor(traceId)).trace))
  }

  /**
   * The recorded id `shown` names, or `undefined` for none. Without aliases (nothing redacts) an id is looked up
   * as recorded. With them, an id in a form the store shows (an alias, or `@e?` / `@l?`) is resolved only as that
   * form: no recorded id of such a form is shown as written, so one that arrives was given out, and names nothing.
   */
  private recorded(shown: string, ids: TraceIds | undefined): string | undefined {
    return ids?.isShown(shown) ? ids.findEvent(shown) : shown
  }

  /** The view's starting string cap and the warning sink the store builds its views with, for a report's own view. */
  viewLimits(): Pick<LoadedEvents, 'maxString' | 'log'> {
    return { maxString: this.deps.maxString, log: this.deps.log }
  }

  private shown(detail: EventDetail, ids: TraceIds | undefined): EventDetail {
    return this.show(ids?.eventShown(detail) ?? detail)
  }

  private show<T>(value: T): T {
    return this.deps.redact ? this.deps.redact.value(value) : value
  }

  /** Error messages carry paths and file content; they leave the store redacted. */
  private scrub(error: unknown): Error {
    if (error instanceof LoadCancelledError || error instanceof SnapshotChangedError) {
      return error
    }
    const out = new Error(this.show(error instanceof Error ? error.message : String(error)))
    if (error instanceof Error) {
      out.name = error.name
    }
    return out
  }

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      throw this.scrub(error)
    }
  }

  private async resolveOrThrow(traceId: string): Promise<ResolvedSession> {
    const session = await this.deps.resolve(traceId)
    if (!session) {
      throw new Error(`unknown trace id: ${traceId}`)
    }
    return session
  }

  /** Through a hold, so another connection's supersede cannot cancel this read: the owner's, else one of its own. */
  private async entryFor(traceId: string, owner?: object): Promise<TraceEntry> {
    const session = await this.resolveOrThrow(traceId)
    const cached = this.cache.get(session.key)
    if (cached) {
      return cached
    }
    const owned = owner ? this.owners.get(owner) : undefined
    if (owned?.key === session.key) {
      await owned.handle.done
    } else {
      const handle = await this.loads.hold(traceId, session)
      try {
        await handle.done
      } finally {
        handle.release()
      }
    }
    const entry = this.cache.get(session.key)
    if (!entry) {
      throw new Error(`${traceId} was evicted before it could be read`)
    }
    return entry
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

  private async stampRefresh(
    traceId: string,
    session: ResolvedSession,
    loaded: LoadedTrace,
    revision: number,
    signal: AbortSignal,
  ): Promise<TraceEntry> {
    const entry = await this.cache.of(session, loaded, revision)
    if (signal.aborted) {
      throw new LoadCancelledError(traceId)
    }
    return entry
  }

  /** Load a canonical or compressed file again for its originals; the entry's pin keeps it while a batch runs. */
  private loadAgain(entry: TraceEntry): Promise<LoadedTrace> {
    return this.deps.load(entry.session, { signal: entry.evicted.signal, onProgress: () => {} })
  }

  /** One record of a compressed log from the reloaded file, for a recorded id; not shown. */
  private compressedDetail(entry: TraceEntry, trace: Trace, id: string, traceId: string): EventDetail {
    const found = compressedRecord(entry.trace, trace, entry.byId, entry.prints, id, traceId)
    return 'unavailable' in found
      ? { ...found.event, originalUnavailable: found.unavailable }
      : { ...found.event, original: found.original }
  }

  /**
   * The event `shown` names, as the view shows it, read whole from its source pointer (or with
   * `originalUnavailable`); not shown. `ids` resolve `shown` once (`recorded`); left out, as recorded.
   */
  private async detail(traceId: string, entry: TraceEntry, shown: string, ids?: TraceIds): Promise<EventDetail> {
    const recorded = this.recorded(shown, ids)
    const index = recorded === undefined ? undefined : entry.byId.get(recorded)
    if (index === undefined) {
      throw new Error(`no event ${shown} in ${traceId}`)
    }
    const event = entry.trace.events[index]!
    if (entry.canonical) {
      const reloaded = await reloadShared(entry, () => this.loadAgain(entry))
      return { ...event, original: canonicalRecord(reloaded, entry.trace, index) }
    }
    const checked = await checkedOriginal(
      this.deps.fs,
      this.deps.readOriginal,
      event,
      entry.stamps.get(event.source.file),
      entry.prints[index]!,
    )
    return 'unavailable' in checked
      ? { ...event, originalUnavailable: checked.unavailable }
      : { ...event, original: checked.original }
  }
}
