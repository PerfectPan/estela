import type { SessionSummary, SessionTarget } from "@rivus/agent-kit/transcript";
import type { SessionFs, Trace, TraceEvent } from "@rivus/estela-kernel";
import { VIEW_BUDGET_BYTES } from "@rivus/estela-kernel";
import type { ExpectedSnapshot, ReadOriginal } from "./source-check.ts";

export const VIEW_BYTES = VIEW_BUDGET_BYTES - 64 * 1024;
export type ResolvedSession = { key: string; target: SessionTarget; expect?: ExpectedSnapshot };
export type TraceRedaction = { value: <T>(value: T) => T; text: (text: string) => string };
export type EventRead = { owner?: object; redact?: TraceRedaction; revision?: number };
export type LoadedTrace = { trace: Trace; canonical: boolean };
export type LoadOpts = { signal: AbortSignal; onProgress: (bytes: number) => void };
export type LoadProgress = { bytesRead: number; totalBytes: number };
export type TraceStoreDeps = {
  resolve: (traceId: string) => ResolvedSession | undefined | Promise<ResolvedSession | undefined>;
  load: (session: ResolvedSession, opts: LoadOpts) => Promise<LoadedTrace>;
  fs: SessionFs;
  readOriginal?: ReadOriginal;
  redact?: TraceRedaction;
  log?: (message: string) => void;
  maxString?: number;
};
export type LoadedEvents = {
  trace: Trace;
  maxString?: number;
  log?: (line: string) => void;
  read: (ids: readonly string[]) => Promise<EventDetail[]>;
};
export type TraceViewResult = {
  kind: "full";
  traceId: string;
  trace: Trace;
  summary: SessionSummary;
  bytes: number;
  revision?: number;
};
export type WatchedTarget = {
  key: string;
  targetPath: string;
  agent?: string;
  files: readonly string[];
  unavailableLanes: readonly string[];
  revision: number;
};
type WithoutOriginal<E> = E extends unknown ? Omit<E, "original"> : never;
export type EventDetail = WithoutOriginal<TraceEvent> &
  ({ originalStatus: "available"; original?: unknown } | { originalStatus: "unavailable"; reason: string });
export type LoadHandle =
  | { cached: true; totalBytes: number }
  | {
      cached: false;
      progress: () => LoadProgress;
      onProgress: (listener: (progress: LoadProgress) => void) => () => void;
      done: Promise<void>;
      release: () => void;
    };
