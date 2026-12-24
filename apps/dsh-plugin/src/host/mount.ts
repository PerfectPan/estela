import process from "node:process";
import { injectReportData, LoadCancelledError, reportFilename, type ReportLocale } from "@rivus/estela-core";
import { createEstelaCore, type EstelaCore, type EstelaCoreOptions } from "@rivus/estela-server/core";
import { CHANNEL, type ReportExportPayload } from "../contract/channel.ts";
import { createChannelHost } from "./channel.ts";
import { resolveConnectionRpc, type HostContext } from "./rpc.ts";
import { createSessionRegistry } from "./sessions.ts";
import type { LoadViewOptions, PluginStore } from "./worker/protocol.ts";
import { createWorkerPluginStore } from "./worker/store-proxy.ts";

export async function loadViewFromCore(core: EstelaCore, traceId: string, options?: LoadViewOptions) {
  const signal = options?.signal;
  const check = (): void => {
    if (signal?.aborted) {
      throw new LoadCancelledError(traceId);
    }
  };
  check();
  const handle = await core.store.open(traceId);
  if (!handle.cached) {
    let onAbort: (() => void) | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => (handle.release(), reject(new LoadCancelledError(traceId)));
      if (signal?.aborted) {
        onAbort();
      } else {
        signal?.addEventListener("abort", onAbort, { once: true });
      }
    });
    cancelled.catch(() => {});
    try {
      await Promise.race([handle.done, cancelled]);
    } finally {
      if (onAbort) {
        signal?.removeEventListener("abort", onAbort);
      }
      handle.release();
    }
  }
  check();
  const value =
    options?.sinceTraceId !== undefined
      ? await core.store.viewSince(traceId, options.sinceTraceId)
      : await core.store.view(traceId);
  check();
  const target = await core.store.watchedTarget(traceId).catch(() => undefined);
  check();
  return {
    value,
    ...(target ? { watchedFiles: [...target.files], unavailableLanes: [...target.unavailableLanes] } : {})
  };
}

export async function buildReportPayload(
  core: EstelaCore,
  traceId: string,
  locale: ReportLocale | undefined,
  templateHtml: string
): Promise<ReportExportPayload> {
  const report = await core.report(traceId, locale);
  return {
    filename: reportFilename(report.trace.session.id),
    html: injectReportData(templateHtml, report),
    truncated: report.truncated,
    events: report.events.length,
    total: report.total
  };
}

/** @internal */
export const createLocalPluginStore = (core: EstelaCore): PluginStore => ({
  cachedKeys: () => core.store.cachedKeys(),
  loadView: (traceId, options) => loadViewFromCore(core, traceId, options),
  event: (traceId, id) => core.store.event(traceId, id),
  report: (traceId, locale, templateHtml) => buildReportPayload(core, traceId, locale, templateHtml)
});

export function mountHost(
  ctx: HostContext,
  opts: {
    readonly platform?: EstelaCoreOptions["platform"];
    readonly workerEntry?: string | URL;
    readonly workerHome?: string;
    readonly readReportShell?: () => Promise<string>;
  } = {}
): void {
  const redacts = (opts.platform?.env ?? process.env).ESTELA_REDACT !== "0";
  let resolveTrace: EstelaCoreOptions["resolve"] = () => undefined;
  const resolve = (id: string) => resolveTrace?.(id);
  const core = createEstelaCore({ ...(opts.platform ? { platform: opts.platform } : {}), redacts, resolve });
  const workerStore =
    !opts.platform && opts.workerEntry !== undefined
      ? createWorkerPluginStore({
          entryUrl: opts.workerEntry,
          redacts,
          home: opts.workerHome ?? core.platform.home,
          resolve
        })
      : undefined;
  const store: PluginStore = workerStore ?? createLocalPluginStore(core);
  const sessions = createSessionRegistry({
    persistence: ctx.sessionPersistence,
    fs: core.platform.fs,
    store,
    redact: core.redact
  });
  resolveTrace = (id) => sessions.resolve(id);
  const shellOpt = opts.readReportShell ? { readReportShell: opts.readReportShell } : {};
  const channel = createChannelHost({ store, redact: core.redact, sessions, ...shellOpt });
  ctx.effect(() => {
    const unregister = resolveConnectionRpc(ctx.connection).handle(CHANNEL, channel.handler);
    return async () => {
      channel.dispose();
      try {
        await unregister?.();
      } catch {
        // Keep disposal fault-contained so an unregister error never leaks the worker or reaches dsh.
      } finally {
        await workerStore?.dispose().catch(() => {});
      }
    };
  }, "@rivus/dsh-estela: /estela rpc channel");
}
