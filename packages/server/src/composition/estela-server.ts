import type { ReportTrace, ResolvedSession, SessionsSignal, TraceStore } from "@rivus/estela-core";
import type { Trace } from "@rivus/estela-kernel";
import type { SessionTarget } from "@rivus/agent-kit/transcript";
import { emptySessionsSignal, NAMESPACE, SESSIONS_STATE } from "@rivus/estela-core";
import { defineDevframe, type DevframeDefinition, type DevframeNodeContext } from "devframe";
import { registerAgentTools } from "../agent-tools/register.ts";
import { SessionCatalog } from "../catalog/session-catalog.ts";
import { createEstelaCore } from "../core/estela-core.ts";
import { exportReport, writeReport } from "../report/report.ts";
import { createServerFunctions } from "../rpc/index.ts";
import { loadSession, type ShellPlatform } from "../sessions/load.ts";
import { sessionTargetLabel } from "../sessions/target.ts";
import { createSessionWatcher } from "../sessions/watch/follow.ts";

export const BASE_PATH = "/__estela/";
export type EstelaApp = {
  packageName: string;
  version: string;
  homepage: string;
  description: string;
  clientAssets: string;
};
export type EstelaServerOptions = {
  app: EstelaApp;
  platform?: ShellPlatform;
  catalog: { index: boolean; contentIndex?: boolean } | undefined;
  launch: SessionTarget | undefined;
  redacts: boolean;
  reportDir?: string;
  log?: (line: string) => void;
};
export type OpenedSession = { traceId: string; trace: Trace };
export type EstelaServer = {
  definition: DevframeDefinition;
  catalog: SessionCatalog | undefined;
  store: TraceStore;
  openLaunch: () => Promise<OpenedSession | undefined>;
  open: (traceId: string) => Promise<OpenedSession>;
  writeReport: (outDir: string, report: ReportTrace) => Promise<void>;
  close: () => void;
};

/** Builds one Estela server's services (core, optional catalog, watcher, MCP tools) and DevFrame definition. */
export function createEstelaServer(options: EstelaServerOptions): EstelaServer {
  let publishSignal: ((signal: SessionsSignal) => void) | undefined;
  let latestSignal: SessionsSignal | undefined;
  const emitSignal = (signal: SessionsSignal): void => {
    latestSignal = signal;
    publishSignal?.(signal);
  };
  let catalog: SessionCatalog | undefined;
  const core = createEstelaCore({
    platform: options.platform,
    redacts: options.redacts,
    resolve: (id) => catalog?.resolve(id),
    log: options.log
  });
  // Summaries wait until setup: the server listens before they compete with it.
  if (options.catalog) {
    catalog = new SessionCatalog({
      platform: core.platform,
      redaction: core.redaction,
      noIndex: !options.catalog.index,
      contentIndex: options.catalog.contentIndex,
      deferSummaries: true,
      redacts: options.redacts,
      announce: emitSignal
    });
  }
  const watcher = createSessionWatcher(core.store);
  const make = async (session: ResolvedSession, trace: Trace): Promise<OpenedSession> => {
    await core.seed(session, trace);
    return { traceId: session.key, trace };
  };
  let launched: Promise<OpenedSession | undefined> | undefined;
  const openLaunch = (): Promise<OpenedSession | undefined> =>
    (launched ??= options.launch
      ? (async (target) => {
          const trace = await loadSession(target, { platform: core.platform });
          return make({ key: catalog ? catalog.openPath(target, trace) : sessionTargetLabel(target), target }, trace);
        })(options.launch)
      : Promise.resolve(undefined));
  const open = async (traceId: string): Promise<OpenedSession> => {
    const session = catalog?.resolve(traceId);
    if (!session) {
      throw new Error(`no session has the trace id ${traceId}`);
    }
    return make(session, await loadSession(session.target, { platform: core.platform }));
  };
  const serverFunctions = createServerFunctions({
    store: core.store,
    listSessions: catalog ? (q) => catalog.listSessions(q) : undefined,
    exportReport: catalog
      ? (q) => exportReport(options.app.clientAssets, core.store, q, { dir: options.reportDir, redact: core.redaction })
      : undefined,
    followTrace: watcher
  });
  const { app } = options;
  const definition = defineDevframe({
    id: "estela",
    name: "Estela",
    version: app.version,
    packageName: app.packageName,
    importMetaUrl: import.meta.url,
    homepage: app.homepage,
    description: app.description,
    icon: "ph:path-duotone",
    basePath: BASE_PATH,
    clientAssets: app.clientAssets,
    // Range makes DevFrame try sequential ports when 7392 is taken instead of falling back to a random port.
    cli: { port: 7392, portRange: [7392, 7491] },
    async setup(ctx: DevframeNodeContext) {
      const scoped = ctx.scope(NAMESPACE);
      serverFunctions.forEach((fn) => scoped.rpc.register(fn));
      await openLaunch();
      if (catalog) {
        await catalog.start();
        catalog.resumeSummaries();
      }
      registerAgentTools(ctx.agent, { store: core.store, catalog, redact: core.redaction });
      void scoped.rpc
        .sharedState<SessionsSignal>(SESSIONS_STATE, { initialValue: emptySessionsSignal() })
        .then((state) => {
          publishSignal = (next) => state.mutate((draft) => Object.assign(draft, next));
          if (latestSignal) {
            publishSignal(latestSignal);
          }
        });
    }
  });
  return {
    definition,
    catalog,
    store: core.store,
    openLaunch,
    open,
    writeReport: (outDir, report) => writeReport(app.clientAssets, outDir, report),
    close: () => {
      watcher.close();
      catalog?.close();
    }
  };
}
