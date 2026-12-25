import {
  applyTraceAppend,
  TRACE_FOLLOW_CHANNEL,
  type TraceFollowEvent,
  type TraceViewResult
} from "@rivus/estela-core";
import { createSignal } from "solid-js";
import { messageOf } from "@/lib/event-text.ts";
import { isCancelled, isLost, NoLogError, type FollowControl, type SessionDriver } from "./load-session.ts";

export const canFollow = (driver: SessionDriver): boolean => driver.follow.kind !== "none";

interface FollowHost {
  traceId: string;
  isAlive: (attempt: number) => boolean;
  onView: (driver: SessionDriver, attempt: number, view: TraceViewResult, isReset: boolean) => void;
  onFatal: (error: unknown) => void;
}

async function listenDriver(
  driver: SessionDriver,
  alive: () => boolean,
  targetId: string,
  setCancel: (cancel: () => void) => void,
  onNotify: () => void,
  onStream: (event: TraceFollowEvent) => void,
  onStarted?: (rev: number) => void
): Promise<void> {
  const f = driver.follow;
  if (f.kind === "notify") {
    setCancel(
      f.subscribe(() => {
        if (alive()) {
          onNotify();
        }
      })
    );
    onStarted?.(0);
    return;
  }
  if (f.kind !== "stream") {
    return;
  }
  const started = await f.start(targetId);
  if (!alive()) {
    return;
  }
  const stream = f.subscribe(TRACE_FOLLOW_CHANNEL, started.followId);
  setCancel(() => stream.cancel());
  onStarted?.(started.revision);
  for await (const event of stream) {
    if (!alive()) {
      break;
    }
    onStream(event);
  }
}

function createNoLogProber(
  driver: SessionDriver,
  traceId: string,
  alive: () => boolean,
  onReady: (view: TraceViewResult) => void,
  onFatal: (error: unknown) => void
): () => void {
  const state = { active: false, again: false };
  const needsRetry = (): boolean => state.again;
  const probe = async (): Promise<void> => {
    if (state.active) {
      state.again = true;
      return;
    }
    state.active = true;
    try {
      do {
        state.again = false;
        try {
          const f = driver.follow;
          const view = await (f.kind === "notify"
            ? f.open()
            : f.kind === "stream"
              ? f.view(traceId)
              : Promise.reject(new NoLogError()));
          if (!alive()) {
            return;
          }
          onReady(view);
          return;
        } catch (caught) {
          if (!alive() || isCancelled(caught)) {
            return;
          }
          if (!(caught instanceof NoLogError)) {
            onFatal(caught);
            return;
          }
        }
      } while (needsRetry());
    } finally {
      state.active = false;
    }
  };
  return () => void probe();
}

async function watchDriverUntilReady(
  driver: SessionDriver,
  traceId: string,
  alive: () => boolean,
  setCancel: (cancel: () => void) => void,
  onReady: (view: TraceViewResult) => void,
  onFatal: (error: unknown) => void
): Promise<void> {
  const trigger = createNoLogProber(driver, traceId, alive, onReady, onFatal);
  try {
    await listenDriver(
      driver,
      alive,
      traceId,
      setCancel,
      trigger,
      (e) => {
        if (e.kind === "append" || e.kind === "reset") {
          trigger();
        }
      },
      trigger
    );
  } catch {
    // Stay on the no-log panel; user can retry manually.
  }
}

interface PullRequest {
  driver: SessionDriver;
  attempt: number;
  gen: number;
  rev: number;
}

interface PullerDeps {
  traceId: string;
  getView: () => TraceViewResult | undefined;
  getRev: () => number;
  setRev: (rev: number) => void;
  isActive: (attempt: number, myGen: number) => boolean;
  commit: (
    driver: SessionDriver,
    attempt: number,
    view: TraceViewResult,
    isReset: boolean,
    fallbackRev?: number
  ) => void;
  clearError: () => void;
  recordError: (driver: SessionDriver, attempt: number, myGen: number, caught: unknown) => void;
}

function createViewPuller(deps: PullerDeps) {
  let inFlight = false;
  let pending: PullRequest | undefined;
  const readPending = () => pending;

  async function applyStep(cur: PullRequest, base: TraceViewResult): Promise<void> {
    const f = cur.driver.follow;
    if (f.kind === "none") {
      return;
    }
    const res = f.kind === "notify" ? await f.refresh(base) : await f.view(base.traceId || deps.traceId);
    if (!deps.isActive(cur.attempt, cur.gen)) {
      return;
    }
    if (res === undefined) {
      deps.setRev(Math.max(deps.getRev(), cur.rev));
      deps.clearError();
      return;
    }
    deps.commit(
      cur.driver,
      cur.attempt,
      res.kind === "append" ? applyTraceAppend(base, res) : res,
      res.kind !== "append",
      cur.rev
    );
  }

  async function pull(driver: SessionDriver, attempt: number, myGen: number, rev: number): Promise<void> {
    if (inFlight) {
      const same = pending?.gen === myGen && pending.attempt === attempt;
      pending = { driver, attempt, gen: myGen, rev: same ? Math.max(pending!.rev, rev) : rev };
      return;
    }
    inFlight = true;
    let cur: PullRequest = { driver, attempt, gen: myGen, rev };
    try {
      while (true) {
        pending = undefined;
        const base = deps.getView();
        if (!base || !deps.isActive(cur.attempt, cur.gen) || cur.driver.follow.kind === "none") {
          return;
        }
        try {
          await applyStep(cur, base);
        } catch (caught) {
          deps.recordError(cur.driver, cur.attempt, cur.gen, caught);
        }
        const next = readPending();
        if (
          !next ||
          !deps.isActive(next.attempt, next.gen) ||
          (next.driver.follow.kind === "stream" && next.gen === cur.gen && next.rev <= deps.getRev())
        ) {
          pending = undefined;
          break;
        }
        cur = next;
      }
    } finally {
      inFlight = false;
    }
  }

  return {
    pull,
    isInFlight: () => inFlight,
    clear: () => {
      pending = undefined;
    }
  };
}

export function createSessionFollow(host: FollowHost) {
  const [supported, setSupported] = createSignal(false);
  const [following, setFollowingSignal] = createSignal(true);
  const [error, setError] = createSignal<string | undefined>(undefined);

  let stopActive: (() => void) | undefined;
  let gen = 0;
  let liveDriver: SessionDriver | undefined;
  let activeAttempt = 0;
  let currentView: TraceViewResult | undefined;
  let currentRev = 0;
  const setCancel = (cancel: () => void) => {
    stopActive = cancel;
  };

  function clearActive(): void {
    const cancel = stopActive;
    stopActive = undefined;
    try {
      cancel?.();
    } catch {
      // Host disposers must never throw into workspace cleanup.
    }
  }

  function commit(
    driver: SessionDriver,
    attempt: number,
    view: TraceViewResult,
    isReset: boolean,
    fallbackRev = 0
  ): void {
    currentView = view;
    currentRev = Math.max(currentRev, view.revision ?? fallbackRev);
    setError(undefined);
    host.onView(driver, attempt, view, isReset);
  }

  const isActive = (attempt: number, myGen: number) => myGen === gen && host.isAlive(attempt) && following();

  function recordError(driver: SessionDriver, attempt: number, myGen: number, caught: unknown): void {
    if (isActive(attempt, myGen) && !isCancelled(caught) && !isLost(driver.status)) {
      setError(messageOf(caught));
    }
  }

  const puller = createViewPuller({
    traceId: host.traceId,
    getView: () => currentView,
    getRev: () => currentRev,
    setRev: (rev) => {
      currentRev = rev;
    },
    isActive,
    commit,
    clearError: () => setError(undefined),
    recordError
  });

  function stop(): void {
    gen += 1;
    clearActive();
    puller.clear();
    setError(undefined);
  }

  function reset(driver?: SessionDriver, attempt = 0): void {
    stop();
    [liveDriver, activeAttempt, currentView, currentRev] = [driver, attempt, undefined, 0];
    if (driver) {
      setSupported(canFollow(driver));
    }
  }

  async function start(driver: SessionDriver, attempt: number, catchUp: boolean): Promise<void> {
    if (!canFollow(driver)) {
      return;
    }
    const myGen = ++gen;
    clearActive();
    puller.clear();
    let seq = currentRev;
    const pull = (rev: number) => void puller.pull(driver, attempt, myGen, rev);
    try {
      await listenDriver(
        driver,
        () => isActive(attempt, myGen),
        currentView?.traceId || host.traceId,
        setCancel,
        () => pull(++seq),
        (event) => {
          if (event.kind === "error") {
            setError(event.reason);
            return;
          }
          setError(undefined);
          if (
            event.kind === "append" &&
            !puller.isInFlight() &&
            currentView &&
            event.delta.baseRevision === currentRev
          ) {
            commit(driver, attempt, applyTraceAppend(currentView, event.delta), false, event.revision);
          } else if (event.revision > currentRev) {
            pull(event.revision);
          }
        },
        (rev) => {
          if (driver.follow.kind === "notify" ? catchUp : rev > currentRev) {
            pull(driver.follow.kind === "notify" ? ++seq : rev);
          }
        }
      );
    } catch (caught) {
      recordError(driver, attempt, myGen, caught);
    }
  }

  function attachReady(driver: SessionDriver, attempt: number, view: TraceViewResult): void {
    [liveDriver, activeAttempt, currentView, currentRev] = [driver, attempt, view, view.revision ?? 0];
    setSupported(canFollow(driver));
    setError(undefined);
    if (canFollow(driver) && following()) {
      void start(driver, attempt, driver.follow.kind === "notify");
    }
  }

  async function watchNoLog(driver: SessionDriver, attempt: number): Promise<void> {
    if (!canFollow(driver) || !following()) {
      return;
    }
    [liveDriver, activeAttempt] = [driver, attempt];
    setSupported(true);
    const myGen = ++gen;
    clearActive();
    await watchDriverUntilReady(
      driver,
      host.traceId,
      () => myGen === gen && host.isAlive(attempt),
      setCancel,
      (view) => {
        clearActive();
        commit(driver, attempt, view, true, view.revision ?? 0);
        if (following()) {
          void start(driver, attempt, driver.follow.kind === "notify");
        }
      },
      host.onFatal
    );
  }

  function setFollowing(next: boolean): void {
    if (next === following()) {
      return;
    }
    setFollowingSignal(next);
    setError(undefined);
    if (!next) {
      stop();
    } else if (currentView && liveDriver && canFollow(liveDriver) && !isLost(liveDriver.status)) {
      void start(liveDriver, activeAttempt, true);
    }
  }

  const control: FollowControl = {
    supported,
    following,
    error,
    setFollowing,
    toggle: () => setFollowing(!following())
  };
  return { control, reset, stop, attachReady, watchNoLog };
}
