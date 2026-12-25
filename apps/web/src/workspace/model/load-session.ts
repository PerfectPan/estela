import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type {
  EventDetail,
  FollowTraceResult,
  LoadProgress,
  ReportTrace,
  TraceFollowEvent,
  TraceViewAppend,
  TraceViewResult
} from "@rivus/estela-core";
import type { Trace, TraceEvent } from "@rivus/estela-kernel";
import { createSignal, onCleanup } from "solid-js";
import { messageOf } from "@/lib/event-text.ts";
import { canFollow, createSessionFollow } from "./session-follow.ts";

export class NoLogError extends Error {
  constructor(message = "This session has no log on disk yet.") {
    super(message);
    this.name = "NoLogError";
  }
}

export class StaleError extends Error {
  constructor(message = "Session log changed since the view was built.") {
    super(message);
    this.name = "StaleError";
  }
}

type WithoutOriginal<E> = E extends unknown ? Omit<E, "original"> : never;
export type SessionEvent = EventDetail | (WithoutOriginal<TraceEvent> & { originalStatus: "not-in-report" });
export const isLost = (s: ConnectionStatus): boolean => s === "disconnected" || s === "error";
export type ConnectionStatus = "connecting" | "connected" | "unauthorized" | "disconnected" | "error";

export interface LoadedSession {
  traceId: string;
  trace: Trace;
  summary: SessionSummary;
  resetGen?: number;
  event: (id: string) => Promise<SessionEvent>;
}

export interface FollowControl {
  supported: () => boolean;
  following: () => boolean;
  error: () => string | undefined;
  setFollowing: (next: boolean) => void;
  toggle: () => void;
}

export type LoadFailure =
  | { readonly kind: "lost" | "no-log" | "error"; readonly reason: string }
  | {
      readonly kind: "parse";
      readonly agent: string;
      readonly file: string;
      readonly line: number;
      readonly reason: string;
    };

type LoadState =
  | { readonly status: "loading"; readonly bytesRead: number; readonly totalBytes: number }
  | { readonly status: "ready"; readonly session: LoadedSession }
  | { readonly status: "error"; readonly failure: LoadFailure };

type SessionFollowSource =
  | { readonly kind: "none" }
  | {
      readonly kind: "stream";
      readonly start: (traceId: string) => Promise<FollowTraceResult>;
      readonly subscribe: (channel: string, id: string) => AsyncIterable<TraceFollowEvent> & { cancel: () => void };
      readonly view: (traceId: string) => Promise<TraceViewResult>;
    }
  | {
      readonly kind: "notify";
      readonly subscribe: (onUpdate: () => void) => () => void;
      readonly refresh: (current: TraceViewResult) => Promise<TraceViewResult | TraceViewAppend | undefined>;
      readonly open: () => Promise<TraceViewResult>;
    };

export interface SessionDriver {
  readonly status: ConnectionStatus;
  readonly onStatus: (listener: (status: ConnectionStatus) => void) => () => void;
  readonly open: (
    traceId: string,
    onProgress: (progress: LoadProgress) => void,
    signal: AbortSignal
  ) => Promise<TraceViewResult>;
  readonly event: (traceId: string, id: string, revision?: number) => Promise<EventDetail>;
  readonly follow: SessionFollowSource;
  readonly bindRevision: boolean;
}

function parseFailure(message: string): LoadFailure {
  const m = /^([\w.-]+): (.+?):(\d+): (.+)$/s.exec(message);
  return m
    ? { kind: "parse", agent: m[1]!, file: m[2]!, line: Number(m[3]), reason: m[4]! }
    : { kind: "error", reason: message };
}

export const isCancelled = (error: unknown): boolean => error instanceof Error && error.name === "LoadCancelledError";
const lostFailure = (): LoadFailure => ({ kind: "lost", reason: "connection lost" });

export function createSessionLoad(
  traceId: string,
  connect: () => Promise<SessionDriver>,
  options: { readonly failOnEventError?: boolean } = {}
) {
  const [state, setState] = createSignal<LoadState>({ status: "loading", bytesRead: 0, totalBytes: 0 });
  let attempt = 0;
  let attemptCtrl: AbortController | undefined;
  let snapshotSeq = 0;
  let resetGen = 0;
  const lifetime = new AbortController();
  let offStatus: (() => void) | undefined;
  const isAborted = () => lifetime.signal.aborted;
  const abortAttempt = () => (attemptCtrl?.abort(), (attemptCtrl = undefined));
  let resetFollow = () => {};
  let reload = () => {};

  function fail(failure: LoadFailure): void {
    snapshotSeq += 1;
    abortAttempt();
    resetFollow();
    setState({ status: "error", failure });
  }

  function makeSession(driver: SessionDriver, mine: number, view: TraceViewResult, gen: number): LoadedSession {
    const mySnap = ++snapshotSeq;
    const resolvedId = view.traceId || traceId;
    const rev = driver.bindRevision ? view.revision : undefined;
    return {
      traceId: resolvedId,
      trace: view.trace,
      summary: view.summary,
      resetGen: gen,
      event: async (id) => {
        try {
          return await driver.event(resolvedId, id, rev);
        } catch (error) {
          if (mine === attempt && mySnap === snapshotSeq && !isAborted()) {
            if (error instanceof StaleError) {
              reload();
            } else if (options.failOnEventError) {
              fail(parseFailure(messageOf(error)));
            }
          }
          throw error;
        }
      }
    };
  }

  const follow = createSessionFollow({
    traceId,
    isAlive: (mine) => mine === attempt && !isAborted(),
    onView: (driver, mine, view, isReset) => {
      if (isReset) {
        resetGen += 1;
      }
      setState({ status: "ready", session: makeSession(driver, mine, view, resetGen) });
    },
    onFatal: (error) => fail(parseFailure(messageOf(error)))
  });
  resetFollow = () => follow.reset();

  async function run(): Promise<void> {
    const mine = ++attempt;
    snapshotSeq += 1;
    abortAttempt();
    follow.reset();
    setState({ status: "loading", bytesRead: 0, totalBytes: 0 });
    const ctrl = (attemptCtrl = new AbortController());
    let driver: SessionDriver | undefined;
    try {
      driver = await connect();
      if (mine !== attempt || isAborted()) {
        return;
      }
      follow.reset(driver, mine);
      offStatus?.();
      offStatus = driver.onStatus((status) => {
        if (!isLost(status) || isAborted()) {
          return;
        }
        if (state().status === "loading") {
          fail(lostFailure());
        } else if (state().status === "ready") {
          follow.stop();
        }
      });
      if (isLost(driver.status)) {
        return fail(lostFailure());
      }
      const view = await driver.open(
        traceId,
        (progress) => {
          if (mine === attempt && !isAborted()) {
            setState((cur) => (cur.status === "loading" ? { status: "loading", ...progress } : cur));
          }
        },
        AbortSignal.any([lifetime.signal, ctrl.signal])
      );
      if (mine !== attempt || isAborted() || state().status === "error") {
        return;
      }
      setState({ status: "ready", session: makeSession(driver, mine, view, ++resetGen) });
      follow.attachReady(driver, mine, view);
    } catch (error) {
      if (mine !== attempt || isAborted() || isCancelled(error) || state().status === "error") {
        return;
      }
      if (error instanceof NoLogError) {
        fail({ kind: "no-log", reason: error.message });
        if (driver && canFollow(driver)) {
          void follow.watchNoLog(driver, mine);
        }
        return;
      }
      fail(driver && isLost(driver.status) ? lostFailure() : parseFailure(messageOf(error)));
    }
  }

  reload = () => void run();
  void run();
  onCleanup(() => {
    lifetime.abort();
    attempt += 1;
    abortAttempt();
    follow.stop();
    offStatus?.();
  });
  return { state, retry: reload, follow: follow.control };
}

export function reportSession(report: ReportTrace): LoadedSession {
  const full = new Map(report.events.map((e) => [e.id, e]));
  const view = new Map(report.trace.events.map((e) => [e.id, e]));
  return {
    traceId: "",
    trace: report.trace,
    summary: report.summary,
    event: async (id) => {
      const found = full.get(id);
      if (found) {
        return found;
      }
      const shown = view.get(id);
      if (!shown) {
        throw new Error(`unknown event ${id}`);
      }
      const { original: _omitted, ...body } = shown;
      return { ...body, originalStatus: "not-in-report" };
    }
  };
}
