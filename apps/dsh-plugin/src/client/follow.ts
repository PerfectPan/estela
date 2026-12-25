import type { ClientSessions, SessionEventWindowLike } from "./types.ts";

/** @internal Settle window past dsh's 200 ms write-batch delay before `session/open` stats disk. */
export const DSH_FLUSH_SETTLE_MS = 260;
/** @internal Single trailing retry delay if `session/open` saw the old stamp right after a durable event. */
export const TRAILING_RETRY_MS = 400;
/** @internal Active-run-only tick for subagent log writes while the parent `eventSource` is quiet. */
export const SUBAGENT_TICK_MS = 2_500;

export interface SessionFollowerOptions {
  readonly settleMs?: number;
  readonly trailingRetryMs?: number;
  readonly subagentTickMs?: number;
  readonly minCooldownMs?: number;
  readonly maxCooldownMs?: number;
  readonly throttleFactor?: number;
  readonly now?: () => number;
}

type TimerState =
  | { readonly kind: "idle" }
  | { readonly kind: "settle" | "retry"; readonly handle: ReturnType<typeof setTimeout> };
type PendingQueue = { readonly queued: false } | { readonly queued: true; readonly minDelay: number };
type DurableState =
  | { readonly kind: "none" }
  | { readonly kind: "pending"; readonly at: number }
  | { readonly kind: "retried" };

function safeCall<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

const isDurableChange = (win: SessionEventWindowLike): boolean =>
  win.change.kind === "settle-assistant" ||
  (win.change.kind === "append" && win.change.entries.some((e) => e.type === "event")) ||
  (win.change.kind === "replace" && win.entries.length > 0);

/** Subscribes to dsh's retained `SessionBinding` to drive live updates without custom sockets or idle polling. */
export function createSessionFollower(
  sessions: ClientSessions | undefined,
  sessionId: string,
  opts: SessionFollowerOptions = {}
) {
  const binding = sessions ? safeCall(() => sessions.binding(sessionId)) : undefined;
  if (!binding) {
    return undefined;
  }
  const settleMs = opts.settleMs ?? DSH_FLUSH_SETTLE_MS;
  const trailingRetryMs = opts.trailingRetryMs ?? TRAILING_RETRY_MS;
  const subagentTickMs = opts.subagentTickMs ?? SUBAGENT_TICK_MS;
  const [minCd, maxCd, factor] = [opts.minCooldownMs ?? 500, opts.maxCooldownMs ?? 15_000, opts.throttleFactor ?? 4];
  const now = opts.now ?? (() => Date.now());

  let activeListener: (() => void) | undefined;
  let timer: TimerState = { kind: "idle" };
  let subagentTimer: ReturnType<typeof setInterval> | undefined;
  let [lastRefreshMs, inFlight] = [0, 0];
  let [lastFinishedAt, lastEmitAt]: [number | undefined, number | undefined] = [undefined, undefined];
  let pending: PendingQueue = { queued: false };
  let durable: DurableState = { kind: "none" };

  const clearTimer = (): void => {
    if (timer.kind !== "idle") {
      clearTimeout(timer.handle);
      timer = { kind: "idle" };
    }
  };
  const clearSubagent = (): void => {
    if (subagentTimer !== undefined) {
      clearInterval(subagentTimer);
      subagentTimer = undefined;
    }
  };
  const cooldown = (): number =>
    lastRefreshMs <= 0 ? 0 : Math.max(minCd, Math.min(maxCd, Math.ceil(lastRefreshMs * factor)));
  const emitNow = (): void => {
    if (activeListener) {
      lastEmitAt = now();
      safeCall(activeListener);
    }
  };
  const armTimer = (kind: "settle" | "retry", delay: number): void => {
    timer = { kind, handle: setTimeout(() => ((timer = { kind: "idle" }), emitNow()), delay) };
  };

  function schedule(minDelay: number): void {
    if (!activeListener) {
      return;
    }
    if (inFlight > 0) {
      const clamped = Math.max(0, minDelay);
      pending = { queued: true, minDelay: pending.queued ? Math.min(pending.minDelay, clamped) : clamped };
      return;
    }
    if (timer.kind === "retry") {
      clearTimer();
    }
    if (timer.kind === "settle") {
      return;
    }
    const anchor =
      lastFinishedAt !== undefined && lastEmitAt !== undefined
        ? Math.max(lastFinishedAt, lastEmitAt)
        : (lastFinishedAt ?? lastEmitAt);
    const delay = Math.max(minDelay, anchor === undefined ? 0 : Math.max(0, anchor + cooldown() - now()));
    if (delay === 0) {
      emitNow();
    } else {
      armTimer("settle", delay);
    }
  }

  function drainPending(): boolean {
    if (!pending.queued) {
      return false;
    }
    const { minDelay } = pending;
    pending = { queued: false };
    schedule(minDelay);
    return true;
  }

  const markDurable = (): void => ((durable = { kind: "pending", at: now() }), schedule(settleMs));
  const syncTick = (running: boolean): void => {
    if (running && activeListener) {
      subagentTimer ??= setInterval(() => schedule(0), subagentTickMs);
    } else {
      clearSubagent();
    }
  };

  return {
    subscribe(onUpdate: () => void): () => void {
      activeListener = onUpdate;
      durable = { kind: "none" };
      lastEmitAt = undefined;
      pending = { queued: false };
      let lastEventRev = safeCall(() => binding.eventSource.getSnapshot())?.revision;
      const initial = safeCall(() => binding.session.getSnapshot());
      let [lastRunning, lastOpenState] = [initial?.running ?? false, initial?.openState];
      syncTick(lastRunning);

      const offEvents = safeCall(() =>
        binding.eventSource.subscribe(() => {
          const win = safeCall(() => binding.eventSource.getSnapshot());
          if (win && win.revision !== lastEventRev) {
            lastEventRev = win.revision;
            if (isDurableChange(win)) {
              markDurable();
            }
          }
        })
      );
      const offSession = safeCall(() =>
        binding.session.subscribe(() => {
          const snap = safeCall(() => binding.session.getSnapshot());
          if (!snap) {
            return;
          }
          syncTick(snap.running);
          if (snap.running !== lastRunning) {
            const ended = lastRunning && !snap.running;
            lastRunning = snap.running;
            if (ended) {
              markDurable();
            }
          }
          if (snap.openState !== lastOpenState) {
            lastOpenState = snap.openState;
            if (snap.openState === "open") {
              schedule(settleMs);
            }
          }
        })
      );

      let disposed = false;
      return () => {
        if (disposed) {
          return;
        }
        disposed = true;
        if (activeListener === onUpdate) {
          activeListener = undefined;
        }
        pending = { queued: false };
        clearTimer();
        clearSubagent();
        if (offEvents) {
          safeCall(offEvents);
        }
        if (offSession) {
          safeCall(offSession);
        }
      };
    },

    beginRefresh: (): void => ((inFlight += 1), clearTimer()),

    noteRefresh(durationMs: number, changed: boolean): void {
      inFlight = Math.max(0, inFlight - 1);
      const finishedAt = now();
      lastFinishedAt = finishedAt;
      if (changed) {
        lastRefreshMs = Math.max(0, durationMs);
      }
      if (inFlight > 0) {
        return;
      }
      if (durable.kind === "pending" && (lastEmitAt === undefined || lastEmitAt < durable.at + settleMs)) {
        pending = { queued: false };
        schedule(Math.max(0, durable.at + settleMs - finishedAt));
      } else if (changed) {
        durable = { kind: "none" };
        clearTimer();
        drainPending();
      } else if (!drainPending() && durable.kind === "pending" && activeListener) {
        durable = { kind: "retried" };
        clearTimer();
        armTimer("retry", Math.max(trailingRetryMs, cooldown()));
      }
    },

    cancelRefresh(): void {
      if ((inFlight = Math.max(0, inFlight - 1)) === 0) {
        drainPending();
      }
    }
  };
}
