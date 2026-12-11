import type { FittedView, SessionFs } from '@rivus/estela-kernel'
import type { Trace } from '@rivus/estela-schema'
import type { LoadedTrace, ResolvedSession, TraceRedaction } from './types.ts'
import type { FileStamp } from './source-check.ts'
import { fingerprints, stampFiles, stampWatchFiles } from './source-check.ts'
import { withoutOriginals, type Reloadable } from './original-reload.ts'
import { TraceIds } from '../trace/ids.ts'

const CAPACITY = 3 // Loaded traces kept in memory, without originals.

/** One loaded trace a store keeps. */
export interface TraceEntry extends Reloadable {
  session: ResolvedSession
  trace: Trace
  canonical: boolean
  /** A compressed log's events read through the platform reader, one whole-file decompression per load. */
  compressed: boolean
  byId: Map<string, number>
  stamps: Map<string, FileStamp>
  /** Primary, subagent, and SQLite `-wal` stamps checked by `isStale` when a watcher attaches. */
  watchStamps: Map<string, FileStamp | null>
  prints: Uint32Array
  /** The view, built on first ask and kept. */
  view?: FittedView
  /** Monotonic revision of this snapshot within its store key. */
  revision: number
  /** True once replaced or evicted while `pinned > 0`; `withEvents` aborts `evicted` on last unpin. */
  detached: boolean
  /** Aborts the reload when the entry is evicted (once unpinned). */
  evicted: AbortController
}

/**
 * The last traces a store loaded, without originals, least recently used first. One that falls out has its
 * reload aborted.
 */
export class TraceCache {
  private readonly fs: SessionFs
  private readonly entries = new Map<string, TraceEntry>()

  constructor(fs: SessionFs) {
    this.fs = fs
  }

  /** Keys of the cached traces, least recently used first. */
  cachedKeys(): string[] {
    return [...this.entries.keys()]
  }

  /** The cached entry for `key`, which becomes the most recently used; `undefined` when it is not cached. */
  get(key: string): TraceEntry | undefined {
    const entry = this.entries.get(key)
    if (entry) {
      this.entries.delete(key)
      this.entries.set(key, entry)
    }
    return entry
  }

  /** The cached entry for `key` without changing LRU order; `undefined` when it is not cached. */
  peek(key: string): TraceEntry | undefined {
    return this.entries.get(key)
  }

  private retire(entry: TraceEntry): void {
    if (entry.pinned > 0) {
      entry.detached = true
    } else {
      entry.evicted.abort()
    }
  }

  /** Keep `entry` in place of the one its key already has, and drop the least recently used beyond the capacity. */
  add(entry: TraceEntry): void {
    const previous = this.entries.get(entry.session.key)
    if (previous && previous !== entry) {
      this.retire(previous)
    }
    this.entries.delete(entry.session.key)
    this.entries.set(entry.session.key, entry)
    while (this.entries.size > CAPACITY) {
      const [key, oldest] = this.entries.entries().next().value!
      this.retire(oldest)
      this.entries.delete(key)
    }
  }

  /** The cache entry of a loaded trace: no originals, event ids indexed, and source files stamped. */
  async of(session: ResolvedSession, loaded: LoadedTrace, revision = 1): Promise<TraceEntry> {
    const prints = fingerprints(loaded.trace)
    const trace = withoutOriginals(loaded.trace)
    const byId = new Map<string, number>()
    trace.events.forEach((event, index) => byId.set(event.id, index))
    const stamps = loaded.canonical ? new Map<string, FileStamp>() : await stampFiles(trace, this.fs)
    const watchStamps = await stampWatchFiles(session.target.path, trace, this.fs)
    // A compressed file's source pointer carries `codec`; the reader decompresses the whole file for one
    // record, so a batch of reads shares one reload instead of one decompression per event.
    const compressed = !loaded.canonical && trace.events.some(event => event.source.codec !== undefined)
    return {
      session,
      trace,
      canonical: loaded.canonical,
      compressed,
      byId,
      stamps,
      watchStamps,
      prints,
      revision,
      pinned: 0,
      detached: false,
      evicted: new AbortController(),
    }
  }
}

/** Unique source file paths observed for one session: its target path plus every stamped event source file. */
export function watchedFilesOf(targetPath: string, entry?: TraceEntry): string[] {
  if (!entry) {
    return [targetPath]
  }
  return [...new Set([targetPath, ...entry.stamps.keys()])]
}

/** Recorded safe lane ids whose subagent log was unavailable on the cached snapshot. */
export function unavailableLanesOf(entry?: TraceEntry): string[] {
  if (!entry) {
    return []
  }
  return entry.trace.agents
    .filter(
      lane =>
        lane.unavailable === true
        && lane.id.length > 0
        && lane.id !== '.'
        && lane.id !== '..'
        && !/[/\\\0]/.test(lane.id),
    )
    .map(lane => lane.id)
}

/**
 * The `TraceIds` of each loaded trace a reader sends, built once per trace and redaction: the reader's own, or
 * one a caller names. Without a redaction there are none: ids are sent as recorded and looked up as recorded.
 */
export class TraceIdMaps {
  private readonly maps = new Map<TraceRedaction | undefined, WeakMap<Trace, TraceIds>>()

  of(trace: Trace, redact: TraceRedaction | undefined): TraceIds | undefined {
    if (!redact) {
      return undefined
    }
    let traces = this.maps.get(redact)
    if (!traces) {
      traces = new WeakMap<Trace, TraceIds>()
      this.maps.set(redact, traces)
    }
    let ids = traces.get(trace)
    if (!ids) {
      ids = new TraceIds(trace, id => redact.text(id) === id)
      traces.set(trace, ids)
    }
    return ids
  }
}
