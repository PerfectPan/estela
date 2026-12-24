import type { TraceFollowEvent, TraceRefreshResult, WatchedTarget } from "@rivus/estela-core";
import type { TraceFollowHandle, TraceFollowSource } from "../../rpc/index.ts";
import { LoadCancelledError } from "@rivus/estela-core";
import { createDirWatcher, defaultWatch, type WatchFactory } from "./directory-watcher.ts";

/** @internal */
export type { WatchFactory };

const DEFAULTS = {
  debounceMs: 250,
  minCooldownMs: 500,
  maxCooldownMs: 15_000,
  throttleFactor: 4,
  pollIntervalMs: 3_000,
  errorBackoffMs: 1_000
} as const;

export type WatchableTraceStore = {
  refresh: (traceId: string, signal?: AbortSignal) => Promise<TraceRefreshResult>;
  watchedTarget: (traceId: string) => Promise<WatchedTarget>;
  isStale: (traceId: string) => Promise<boolean>;
};
export type SessionWatcherOptions = {
  watch?: WatchFactory;
  now?: () => number;
  debounceMs?: number;
  minCooldownMs?: number;
  maxCooldownMs?: number;
  throttleFactor?: number;
  pollIntervalMs?: number;
  errorBackoffMs?: number;
};
export type SessionWatcher = TraceFollowSource & { close: () => void };
type WatcherConfig = Required<Omit<SessionWatcherOptions, "watch">> & { watchFn: WatchFactory };
type RefreshPhase =
  | { kind: "idle" }
  | { kind: "scheduled"; timer: ReturnType<typeof setTimeout>; at: number }
  | { kind: "running"; controller: AbortController; dirty: boolean }
  | { kind: "stopped" };

function createWatchEntry(
  store: WatchableTraceStore,
  cfg: WatcherConfig,
  target: WatchedTarget,
  traceId: string,
  onDispose: () => void
) {
  const listeners = new Set<(event: TraceFollowEvent) => void>();
  let [holders, rev, lastReadMs, lastFinishedAt, errorCount] = [0, target.revision, 0, 0, 0];
  let phase: RefreshPhase = { kind: "idle" };
  let runRefresh = async (): Promise<void> => {};
  const emit = (event: TraceFollowEvent): void => listeners.forEach((fn) => fn(event));
  const cooldown = (): number =>
    Math.max(cfg.minCooldownMs, Math.min(cfg.maxCooldownMs, Math.ceil(lastReadMs * cfg.throttleFactor)));

  const scheduleAt = (delay: number): void => {
    if (phase.kind === "stopped" || phase.kind === "running") {
      return;
    }
    const clamped = Math.max(0, delay);
    const at = cfg.now() + clamped;
    if (phase.kind === "scheduled") {
      if (phase.at <= at) {
        return;
      }
      clearTimeout(phase.timer);
    }
    const timer = setTimeout(() => {
      if (phase.kind === "scheduled" && phase.timer === timer) {
        phase = { kind: "idle" };
        void runRefresh();
      }
    }, clamped);
    timer.unref();
    phase = { kind: "scheduled", timer, at };
  };
  const scheduleRefresh = (immediate = false): void => {
    if (phase.kind === "stopped") {
      return;
    }
    if (phase.kind === "running") {
      phase.dirty = true;
      return;
    }
    const rem = lastFinishedAt === 0 ? 0 : Math.max(0, lastFinishedAt + cooldown() - cfg.now());
    scheduleAt(immediate ? rem : Math.max(cfg.debounceMs, rem));
  };

  const dirs = createDirWatcher({
    targetPath: target.targetPath,
    watchFn: cfg.watchFn,
    pollIntervalMs: cfg.pollIntervalMs,
    onChange: () => scheduleRefresh()
  });
  runRefresh = async (): Promise<void> => {
    if (phase.kind === "stopped") {
      return;
    }
    const controller = new AbortController();
    const running: Extract<RefreshPhase, { kind: "running" }> = { kind: "running", controller, dirty: false };
    phase = running;
    let retryDelay: number | undefined;
    try {
      const result = await store.refresh(traceId, controller.signal);
      if (phase !== running || controller.signal.aborted) {
        return;
      }
      lastReadMs = result.readMs;
      lastFinishedAt = cfg.now();
      dirs.sync(result.watchedFiles, result.unavailableLanes);
      const { update } = result;
      const prevRev = rev;
      rev = update.revision;
      const updatedAt = cfg.now();
      if (update.kind === "append") {
        errorCount = 0;
        emit({ kind: "append", revision: rev, updatedAt, delta: update.delta });
      } else if (update.kind === "reset" || rev > prevRev) {
        errorCount = 0;
        emit({ kind: "reset", revision: rev, updatedAt });
      } else if (errorCount > 0) {
        errorCount = 0;
        emit({ kind: "watching", revision: rev, updatedAt });
      }
    } catch (error) {
      if (phase !== running || controller.signal.aborted || error instanceof LoadCancelledError) {
        return;
      }
      errorCount += 1;
      lastFinishedAt = cfg.now();
      emit({
        kind: "error",
        revision: rev,
        updatedAt: cfg.now(),
        reason: error instanceof Error ? error.message : String(error)
      });
      retryDelay = Math.min(
        cfg.maxCooldownMs,
        Math.max(cfg.errorBackoffMs, cooldown()) * 2 ** Math.min(errorCount - 1, 4)
      );
    } finally {
      if (phase === running) {
        phase = { kind: "idle" };
        if (running.dirty) {
          scheduleRefresh(true);
        } else if (retryDelay !== undefined) {
          scheduleAt(retryDelay);
        }
      }
    }
  };
  dirs.sync(target.files, target.unavailableLanes);
  void store
    .isStale(traceId)
    .then((stale) => {
      if (stale && phase.kind !== "stopped") {
        scheduleRefresh(true);
      }
    })
    .catch(() => {});

  const teardown = (): void => {
    if (phase.kind === "stopped") {
      return;
    }
    const prev = phase;
    phase = { kind: "stopped" };
    if (prev.kind === "scheduled") {
      clearTimeout(prev.timer);
    } else if (prev.kind === "running") {
      prev.controller.abort();
    }
    dirs.close();
    listeners.clear();
    onDispose();
  };

  return {
    teardown,
    attach(subscriberTraceId: string): TraceFollowHandle {
      holders += 1;
      let released = false;
      const owned = new Set<(event: TraceFollowEvent) => void>();
      return {
        get revision() {
          return rev;
        },
        onEvent: (listener) => {
          if (released || phase.kind === "stopped") {
            return () => {};
          }
          const wrapped =
            subscriberTraceId === traceId
              ? listener
              : (e: TraceFollowEvent) =>
                  listener(e.kind === "append" ? { ...e, delta: { ...e.delta, traceId: subscriberTraceId } } : e);
          owned.add(wrapped);
          listeners.add(wrapped);
          return () => {
            owned.delete(wrapped);
            listeners.delete(wrapped);
          };
        },
        release: () => {
          if (released) {
            return;
          }
          released = true;
          owned.forEach((l) => listeners.delete(l));
          owned.clear();
          if (--holders <= 0) {
            teardown();
          }
        }
      };
    }
  };
}

export function createSessionWatcher(store: WatchableTraceStore, options: SessionWatcherOptions = {}): SessionWatcher {
  const cfg: WatcherConfig = {
    ...DEFAULTS,
    ...options,
    watchFn: options.watch ?? defaultWatch,
    now: options.now ?? (() => Date.now())
  };
  const entries = new Map<string, ReturnType<typeof createWatchEntry>>();
  let closed = false;
  const checkOpen = (): void => {
    if (closed) {
      throw new Error("session watcher is closed");
    }
  };
  return {
    async follow(traceId) {
      checkOpen();
      const target = await store.watchedTarget(traceId);
      checkOpen();
      let entry = entries.get(target.key);
      if (!entry) {
        entry = createWatchEntry(store, cfg, target, traceId, () => {
          if (entries.get(target.key) === entry) {
            entries.delete(target.key);
          }
        });
        entries.set(target.key, entry);
      }
      return entry.attach(traceId);
    },
    close() {
      closed = true;
      entries.forEach((entry) => entry.teardown());
    }
  };
}
