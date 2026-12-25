import { readOriginal, type ReadOriginalError, type SessionAdapters } from "@rivus/agent-kit/sessions";
import {
  CURRENT_TRACE_ID,
  LoadCancelledError,
  loadedReport,
  SnapshotChangedError,
  TraceStore,
  type ReportLocale,
  type ReportTrace,
  type ResolvedSession
} from "@rivus/estela-core";
import { isCanonicalTraceFile, type Trace } from "@rivus/estela-kernel";
import { loadSession, type ShellPlatform } from "../sessions/load.ts";
import { createShellPlatform, hardenPlatform } from "../sessions/node-platform.ts";
import { serverRedaction, type HomeRedaction, type Redactor } from "../sessions/redaction.ts";

export { traceIdOf } from "../sessions/target.ts";
export type EstelaCoreOptions = {
  platform?: ShellPlatform;
  adapters?: SessionAdapters;
  redacts: boolean;
  resolve?: (traceId: string) => ResolvedSession | undefined;
  log?: (line: string) => void;
};
export type EstelaCore = {
  platform: ShellPlatform;
  redaction: HomeRedaction;
  store: TraceStore;
  seed: (session: ResolvedSession, trace: Trace) => Promise<void>;
  redact: Redactor;
  report: (traceId: string, locale?: ReportLocale) => Promise<ReportTrace>;
};
const originalFailure = (e: ReadOriginalError): string =>
  e._tag === "ReadFailed"
    ? e.message
    : e._tag === "SourceChanged"
      ? "the source changed since it was loaded"
      : "the session no longer exists";

/** DevFrame-free, SQLite-index-free core services: hardened platform, TraceStore, redaction, and reports. */
export function createEstelaCore(options: EstelaCoreOptions): EstelaCore {
  const platform = options.platform ? hardenPlatform(options.platform) : createShellPlatform();
  const redaction = serverRedaction(platform.home);
  const { fs } = platform;
  const canonicalOf = (s: ResolvedSession): Promise<boolean> => isCanonicalTraceFile(s.target.path, fs);
  let current: ResolvedSession | undefined;
  const { log } = options;
  const store = new TraceStore({
    resolve: (traceId) => (traceId === CURRENT_TRACE_ID ? current : options.resolve?.(traceId)),
    fs,
    async load(session, opts) {
      const [trace, canonical] = await Promise.all([
        loadSession(session.target, {
          platform,
          ...(options.adapters ? { adapters: options.adapters } : {}),
          signal: opts.signal,
          onProgress: opts.onProgress
        }),
        canonicalOf(session)
      ]);
      return { trace, canonical };
    },
    readOriginal: async (source) => {
      const read = await readOriginal(platform, source);
      if (!read.ok) {
        throw new Error(originalFailure(read.error));
      }
      return read.value;
    },
    redact: options.redacts ? redaction : undefined,
    log: log ? (msg) => log(options.redacts ? redaction.text(msg) : msg) : undefined
  });
  return {
    platform,
    redaction,
    store,
    seed: async (session, trace) => {
      current = session;
      await store.seed(session, { trace, canonical: await canonicalOf(session) });
    },
    redact: options.redacts ? redaction.text : (text) => text,
    async report(traceId, locale) {
      try {
        return await loadedReport(store, traceId, { redact: redaction, locale });
      } catch (error) {
        if (error instanceof SnapshotChangedError || error instanceof LoadCancelledError) {
          throw error;
        }
        // No cause: it could carry an unredacted home path or token when `redacts` is false.
        throw new Error(redaction.text(error instanceof Error ? error.message : String(error)));
      }
    }
  };
}
