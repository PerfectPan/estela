import { readFile } from "node:fs/promises";
import type { EstelaCore } from "@rivus/estela-server/core";
import * as z from "zod/mini";
import { channelInputs } from "../contract/channel.ts";
import { isUnavailableEventPayload } from "../contract/view-codec.ts";
import { refusal, type HostPeer, type RpcFailureResult, type RpcHandler, type RpcHandlerResult } from "./rpc.ts";
import { FIXED_FAILURE_MESSAGE, STALE_MESSAGE, type IssuedSession, type SessionRegistry } from "./sessions.ts";
import type { PluginStore } from "./worker/protocol.ts";

/** `true` in `dist/host.mjs` (`define` in `vite.config.ts`); undeclared when Node runs `src/` directly. */
declare const ESTELA_DSH_BUNDLE: true;

const shellUrl = (): URL =>
  new URL(
    typeof ESTELA_DSH_BUNDLE !== "undefined" ? "./report-shell.html" : "../../dist/report-shell.html",
    import.meta.url
  );
const snapshotChangedSchema = z.object({ name: z.literal("SnapshotChangedError") });
const loadCancelledSchema = z.object({ name: z.literal("LoadCancelledError") });
const closedRefusal = (): RpcFailureResult => refusal("estela/closed", "the plugin is closed");
const failedRefusal = (): RpcFailureResult => refusal("estela/failed", FIXED_FAILURE_MESSAGE);
const badReq = (): RpcFailureResult => refusal("estela/bad-request", "invalid request payload");

/** Creates the `/estela` RPC channel handler and disposer. Never throws into dsh. */
export function createChannelHost(deps: {
  readonly store: PluginStore;
  readonly redact: EstelaCore["redact"];
  readonly sessions: SessionRegistry;
  readonly readReportShell?: () => Promise<string>;
}) {
  let disposed = false;
  const disposeController = new AbortController();
  let cachedShell: string | undefined;
  let loadingShell: Promise<string> | undefined;
  const readShell = deps.readReportShell ?? (() => readFile(shellUrl(), "utf8"));
  const isDisposed = (): boolean => disposed;
  const interrupted = (sig?: AbortSignal): RpcFailureResult | undefined =>
    isDisposed() ? closedRefusal() : sig?.aborted ? failedRefusal() : undefined;

  const loadShell = (): Promise<string> =>
    cachedShell !== undefined
      ? Promise.resolve(cachedShell)
      : (loadingShell ??= readShell()
          .then((html) => ((cachedShell = html), html))
          .finally(() => void (loadingShell = undefined)));

  function storeFailure(error: unknown, traceId: string, signal?: AbortSignal): RpcFailureResult {
    if (isDisposed()) {
      return closedRefusal();
    }
    if (z.safeParse(snapshotChangedSchema, error).success) {
      deps.sessions.invalidate(traceId);
      return refusal("estela/stale", STALE_MESSAGE);
    }
    if (signal?.aborted || z.safeParse(loadCancelledSchema, error).success) {
      return failedRefusal();
    }
    return error instanceof Error && error.message
      ? refusal("estela/failed", deps.redact(error.message))
      : failedRefusal();
  }

  async function withSession(
    traceId: string,
    signal: AbortSignal | undefined,
    run: (session: IssuedSession) => Promise<RpcHandlerResult>
  ): Promise<RpcHandlerResult> {
    const ready = await deps.sessions.checkReady(traceId);
    if (!ready.ok) {
      return isDisposed() ? closedRefusal() : ready.result;
    }
    const stop = interrupted(signal);
    if (stop) {
      return stop;
    }
    const unpin = deps.sessions.pin(traceId, ready.session);
    try {
      return interrupted(signal) ?? (await run(ready.session));
    } catch (error) {
      return storeFailure(error, traceId, signal);
    } finally {
      unpin();
    }
  }

  async function dispatch(
    endpoint: string,
    payload: unknown,
    signal: AbortSignal,
    peer: HostPeer | undefined
  ): Promise<RpcHandlerResult> {
    if (isDisposed() || peer?.principal?.kind !== "owner") {
      return isDisposed() ? closedRefusal() : refusal("estela/forbidden", "only the owner may read sessions");
    }
    const merged = () => AbortSignal.any([signal, disposeController.signal]);
    const onTrace = <S extends z.ZodMiniType<{ traceId: string }>>(
      schema: S,
      sig: AbortSignal | undefined,
      run: (data: z.output<S>, session: IssuedSession) => Promise<RpcHandlerResult>
    ): Promise<RpcHandlerResult> | RpcFailureResult => {
      const p = z.safeParse(schema, payload);
      return p.success ? withSession(p.data.traceId, sig, (session) => run(p.data, session)) : badReq();
    };
    switch (endpoint) {
      case "session/open": {
        const p = z.safeParse(channelInputs["session/open"], payload);
        if (!p.success) {
          return badReq();
        }
        const opened = await deps.sessions.open(p.data.sessionId, merged());
        return isDisposed()
          ? closedRefusal()
          : opened.ok
            ? { ok: true, value: { traceId: opened.traceId } }
            : opened.result;
      }
      case "trace/view":
        return onTrace(channelInputs["trace/view"], signal, async (data, session) => {
          const opts = { ...(data.sinceTraceId ? { sinceTraceId: data.sinceTraceId } : {}), signal: merged() };
          const loaded = await deps.store.loadView(data.traceId, opts);
          const stop = interrupted(signal);
          if (stop) {
            return stop;
          }
          deps.sessions.rememberSourceFiles(session, loaded.watchedFiles, loaded.unavailableLanes);
          return { ok: true, value: loaded.value };
        });
      case "trace/event":
        return onTrace(channelInputs["trace/event"], undefined, async (data, session) => {
          const ev = await deps.store.event(data.traceId, data.id);
          if (isDisposed()) {
            return closedRefusal();
          }
          const stale = isUnavailableEventPayload(ev)
            ? await deps.sessions.checkUnavailableEvent(data.traceId, session)
            : undefined;
          return stale ? (isDisposed() ? closedRefusal() : stale) : { ok: true, value: ev };
        });
      case "trace/report":
        return onTrace(channelInputs["trace/report"], signal, async (data) => {
          const shell = await loadShell().catch(() => undefined);
          if (shell === undefined) {
            return isDisposed() ? closedRefusal() : refusal("estela/failed", "the report template could not be loaded");
          }
          return interrupted(signal) ?? { ok: true, value: await deps.store.report(data.traceId, data.locale, shell) };
        });
      default:
        return refusal("estela/bad-request", "unknown endpoint");
    }
  }

  const handler: RpcHandler = async (endpoint, payload, signal, peer) => {
    const sig = disposeController.signal;
    let onDispose: (() => void) | undefined;
    const disposedP = sig.aborted
      ? Promise.resolve(closedRefusal())
      : new Promise<RpcHandlerResult>(
          (r) => ((onDispose = () => r(closedRefusal())), sig.addEventListener("abort", onDispose, { once: true }))
        );
    const work = dispatch(endpoint, payload, signal, peer).catch((): RpcHandlerResult =>
      isDisposed() ? closedRefusal() : failedRefusal()
    );
    try {
      return await Promise.race([work, disposedP]);
    } finally {
      if (onDispose) {
        sig.removeEventListener("abort", onDispose);
      }
    }
  };

  return {
    handler,
    dispose() {
      if (!disposed) {
        disposed = true;
        deps.sessions.close();
        disposeController.abort();
      }
    }
  };
}
