import type { FittedView, Trace } from "@rivus/estela-kernel";
import { fold, summaryOf } from "@rivus/estela-kernel";
import * as t from "./types.ts";
import * as sc from "./source-check.ts";
import { TraceIds } from "../trace/ids.ts";
import {
  diffTraceView,
  type DiffViewSnapshot,
  type TraceRefreshResult,
  type TraceRefreshUpdate
} from "../trace/view-delta.ts";

const CAPACITY = 3;
type TraceStorage = { kind: "canonical" } | { kind: "compressed" | "plain"; stamps: Map<string, sc.FileStamp> };
export type TraceEntry = {
  session: t.ResolvedSession;
  trace: Trace;
  storage: TraceStorage;
  byId: Map<string, number>;
  watchStamps: Map<string, sc.FileStamp | null>;
  prints: Uint32Array;
  view?: FittedView;
  revision: number;
  pinned: number;
  reload?: Promise<Trace>;
  detached: boolean;
  evicted: AbortController;
};
export class LoadCancelledError extends Error {
  constructor(traceId: string) {
    super(`load of ${traceId} was cancelled`);
    this.name = "LoadCancelledError";
  }
}
export class SnapshotChangedError extends Error {
  constructor(traceId: string, message?: string) {
    super(message ?? `snapshot of ${traceId} changed`);
    this.name = "SnapshotChangedError";
  }
}

export const fail = (message: string): never => {
  throw new Error(message);
};
export function getOr<K, V>(map: { get(k: K): V | undefined; set(k: K, v: V): unknown }, key: K, init: () => V): V {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const value = init();
  map.set(key, value);
  return value;
}
export const isSafeLaneId = (id: string): boolean => id.length > 0 && id !== "." && id !== ".." && !/[/\\\0]/.test(id);
export const withoutOriginals = (trace: Trace): Trace => ({
  ...trace,
  events: trace.events.map((e) => {
    if (!("original" in e)) {
      return e;
    }
    const { original: _o, ...rest } = e;
    return rest;
  })
});
export const snapshotOf = (e: TraceEntry, view: FittedView): DiffViewSnapshot => ({
  view,
  prints: e.prints,
  fullEvents: e.trace.events,
  fullSession: e.trace.session
});
export const watchedFilesOf = (targetPath: string, entry?: TraceEntry): string[] =>
  !entry || entry.storage.kind === "canonical"
    ? [targetPath]
    : [...new Set([targetPath, ...entry.storage.stamps.keys()])];
export const unavailableLanesOf = (entry?: TraceEntry): string[] =>
  entry ? entry.trace.agents.filter((l) => l.unavailable === true && isSafeLaneId(l.id)).map((l) => l.id) : [];

export function reloadShared(
  entry: Pick<TraceEntry, "pinned" | "reload">,
  load: () => Promise<{ trace: Trace }>
): Promise<Trace> {
  if (!entry.reload) {
    const reload = (entry.reload = load().then((l) => l.trace));
    const clear = (): void => {
      if (entry.reload === reload && entry.pinned === 0) {
        entry.reload = undefined;
      }
    };
    reload.then(clear, clear);
  }
  return entry.reload;
}

export const matchingEvent = (reloaded: Trace, i: number, id: string) =>
  reloaded.events[i]?.id === id ? reloaded.events[i] : reloaded.events.find((e) => e.id === id);

export function compressedDetail(entry: TraceEntry, reloaded: Trace, id: string, traceId: string): t.EventDetail {
  const index = entry.byId.get(id) ?? fail(`no event ${id} in ${traceId}`);
  const ev = entry.trace.events[index]!;
  const again = matchingEvent(reloaded, index, id);
  const unavail = (detail: string): t.EventDetail => ({
    ...ev,
    originalStatus: "unavailable",
    reason: `${ev.source.file} changed since it was loaded; line ${ev.source.line} ${detail}`
  });
  return again === undefined
    ? unavail("is gone")
    : sc.fingerprint(again.original, true) !== entry.prints[index]!
      ? unavail("holds a different record")
      : { ...ev, originalStatus: "available", original: again.original };
}

export function createIdCache(): (trace: Trace, redact: t.TraceRedaction | undefined) => TraceIds | undefined {
  const maps = new Map<t.TraceRedaction, WeakMap<Trace, TraceIds>>();
  return (trace, redact) =>
    redact
      ? getOr(
          getOr(maps, redact, () => new WeakMap()),
          trace,
          () => new TraceIds(trace, (id) => redact.text(id) === id)
        )
      : undefined;
}

type PendingLoad = {
  ctrl: AbortController;
  holders: number;
  settled: boolean;
  progress: t.LoadProgress;
  listeners: Set<(p: t.LoadProgress) => void>;
  promise: Promise<TraceEntry>;
};

async function buildTraceEntry(
  fs: t.TraceStoreDeps["fs"],
  session: t.ResolvedSession,
  loaded: t.LoadedTrace
): Promise<TraceEntry> {
  const trace = withoutOriginals(loaded.trace);
  const storage: TraceStorage = loaded.canonical
    ? { kind: "canonical" }
    : {
        kind: trace.events.some((e) => e.source.codec !== undefined) ? "compressed" : "plain",
        stamps: await sc.stampFiles(trace, fs)
      };
  return {
    session,
    trace,
    storage,
    byId: new Map(trace.events.map((e, i) => [e.id, i])),
    watchStamps: await sc.stampWatchFiles(session.target.path, trace, fs),
    prints: sc.fingerprints(loaded.trace),
    revision: 0,
    pinned: 0,
    detached: false,
    evicted: new AbortController()
  };
}

function attachPendingHandle(traceId: string, p: PendingLoad): t.LoadHandle {
  p.holders += 1;
  let released = false;
  const done = p.promise.then(() => undefined);
  done.catch(() => {});
  return {
    cached: false,
    progress: () => p.progress,
    done,
    onProgress: (fn) => {
      if (p.settled) {
        return () => {};
      }
      p.listeners.add(fn);
      return () => p.listeners.delete(fn);
    },
    release: () => {
      if (!released) {
        released = true;
        if (--p.holders <= 0 && !p.settled) {
          p.ctrl.abort(new LoadCancelledError(traceId));
        }
      }
    }
  };
}

function retireEntry(e: TraceEntry): void {
  if (e.pinned > 0) {
    e.detached = true;
    return;
  }
  e.evicted.abort();
}

function touchEntry(entries: Map<string, TraceEntry>, key: string, entry: TraceEntry): TraceEntry {
  entries.delete(key);
  entries.set(key, entry);
  return entry;
}

export function createStoreState(
  deps: Pick<t.TraceStoreDeps, "fs" | "load">,
  ensureView: (traceId: string, entry: TraceEntry) => FittedView,
  scrub: (error: unknown) => Error
) {
  const entries = new Map<string, TraceEntry>();
  const active = new Map<string, Set<{ superseded: boolean }>>();
  let nextRev = 0;
  const get = (key: string): TraceEntry | undefined => {
    const entry = entries.get(key);
    return entry ? touchEntry(entries, key, entry) : undefined;
  };
  const commit = (entry: TraceEntry): number => {
    entry.revision = ++nextRev;
    for (const tk of active.get(entry.session.key) ?? []) {
      tk.superseded = true;
    }
    const prev = entries.get(entry.session.key);
    if (prev && prev !== entry) {
      retireEntry(prev);
    }
    touchEntry(entries, entry.session.key, entry);
    while (entries.size > CAPACITY) {
      const [k, oldest] = entries.entries().next().value!;
      retireEntry(oldest);
      entries.delete(k);
    }
    return entry.revision;
  };
  const of = (session: t.ResolvedSession, loaded: t.LoadedTrace): Promise<TraceEntry> =>
    buildTraceEntry(deps.fs, session, loaded);
  const loadEntry = async (session: t.ResolvedSession, opts: t.LoadOpts, check: () => void): Promise<TraceEntry> => {
    const loaded = await deps.load(session, opts);
    check();
    const entry = await of(session, loaded);
    check();
    return entry;
  };

  const pendingMap = new Map<string, PendingLoad>();
  const totalBytes = async (s: t.ResolvedSession): Promise<number> =>
    (await deps.fs.stat(s.target.path, { followSymlinks: true }))?.size ?? 0;
  const activePending = (key: string): PendingLoad | undefined => {
    const p = pendingMap.get(key);
    return p && !p.ctrl.signal.aborted ? p : undefined;
  };
  const start = (traceId: string, session: t.ResolvedSession, total: number): PendingLoad => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    const s = {
      ctrl,
      holders: 0,
      settled: false,
      progress: { bytesRead: 0, totalBytes: total },
      listeners: new Set<(p: t.LoadProgress) => void>()
    };
    const onProgress = (bytes: number): void => {
      s.progress = { bytesRead: total > 0 ? Math.min(bytes, total) : bytes, totalBytes: total };
      s.listeners.forEach((fn) => fn(s.progress));
    };
    const checkSnapshot = async (): Promise<void> => {
      if (session.expect && !(await sc.stampsMatch(deps.fs, session.target.path, session.expect))) {
        throw new SnapshotChangedError(traceId);
      }
    };
    const promise = (async () => {
      try {
        const entry = await loadEntry(session, { signal, onProgress }, () => signal.throwIfAborted());
        await checkSnapshot();
        signal.throwIfAborted();
        commit(entry);
        onProgress(total);
        return entry;
      } catch (error) {
        if (signal.aborted) {
          throw new LoadCancelledError(traceId);
        }
        if (!(error instanceof SnapshotChangedError)) {
          await checkSnapshot();
        }
        throw scrub(error);
      } finally {
        s.settled = true;
        s.listeners.clear();
        if (pendingMap.get(session.key)?.ctrl === ctrl) {
          pendingMap.delete(session.key);
        }
      }
    })();
    promise.catch(() => {});
    const pending: PendingLoad = Object.assign(s, { promise });
    if (!s.settled) {
      pendingMap.set(session.key, pending);
    }
    return pending;
  };

  return {
    cachedKeys: (): string[] => [...entries.keys()],
    peek: (key: string): TraceEntry | undefined => entries.get(key),
    get,
    commit,
    of,
    async hold(
      traceId: string,
      session: t.ResolvedSession,
      current: () => boolean = () => true
    ): Promise<t.LoadHandle> {
      const cached = get(session.key);
      let p = cached ? undefined : activePending(session.key);
      if (!p) {
        const total = await totalBytes(session);
        if (cached || get(session.key)) {
          return { cached: true, totalBytes: total };
        }
        p = activePending(session.key);
        if (!p) {
          if (!current()) {
            throw new LoadCancelledError(traceId);
          }
          p = start(traceId, session, total);
        }
      }
      return attachPendingHandle(traceId, p);
    },
    async refresh(traceId: string, session: t.ResolvedSession, signal?: AbortSignal): Promise<TraceRefreshResult> {
      const startedAt = Date.now();
      const sig = signal ?? new AbortController().signal;
      const checkAborted = (): void => {
        if (sig.aborted) {
          throw new LoadCancelledError(traceId);
        }
      };
      const res = (update: TraceRefreshUpdate, entry: TraceEntry): TraceRefreshResult => ({
        update,
        readMs: Math.max(0, Date.now() - startedAt),
        watchedFiles: watchedFilesOf(session.target.path, entry),
        unavailableLanes: unavailableLanesOf(entry)
      });
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const prev = entries.get(session.key);
        const token = { superseded: false };
        const set = getOr(active, session.key, () => new Set()).add(token);
        let nextEntry: TraceEntry;
        try {
          nextEntry = await loadEntry(session, { signal: sig, onProgress: () => {} }, checkAborted);
        } catch (error) {
          checkAborted();
          throw error;
        } finally {
          set.delete(token);
          if (set.size === 0) {
            active.delete(session.key);
          }
        }
        if (token.superseded) {
          if (attempt === 0) {
            continue;
          }
          const latest = entries.get(session.key);
          if (latest) {
            return res({ kind: "reset", revision: latest.revision }, latest);
          }
        }
        const update = diffTraceView(
          prev?.view ? snapshotOf(prev, prev.view) : undefined,
          snapshotOf(nextEntry, ensureView(traceId, nextEntry)),
          {
            traceId,
            baseRevision: prev?.revision ?? 0,
            nextRevision: nextRev + 1,
            summary: summaryOf(fold(nextEntry.trace))
          }
        );
        if (update.kind === "unchanged" && prev) {
          if (prev.storage.kind !== "canonical" && nextEntry.storage.kind !== "canonical") {
            prev.storage.stamps = nextEntry.storage.stamps;
          }
          prev.watchStamps = nextEntry.watchStamps;
          return res(update, nextEntry);
        }
        const revision = commit(nextEntry);
        const nextUpdate =
          update.kind === "append"
            ? { ...update, revision, delta: { ...update.delta, revision } }
            : { ...update, revision };
        return res(nextUpdate, nextEntry);
      }
      throw new Error(`refresh of ${traceId} exhausted concurrent retries`);
    }
  };
}
