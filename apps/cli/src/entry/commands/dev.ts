import { randomBytes } from "node:crypto";
import { homedir as homeDir } from "node:os";
import { stripVTControlCharacters } from "node:util";
import type { SessionTarget } from "@rivus/agent-kit/transcript";
import type { DevframeDefinition } from "devframe";
import type { DevframeAuthHandler } from "devframe/node/auth";
import { BASE_PATH, type OpenedSession, type SessionCatalog } from "@rivus/estela-server";
import { createDevServer } from "devframe/adapters/dev";
import { buildOtpAuthUrl } from "devframe/node/auth";
import { createAuthBanner, createInteractiveAuth, type AuthBannerInfo } from "devframe/recipes/interactive-auth";
import { open } from "devframe/utils/open";
import { createEstelaServer } from "../../server.ts";
import { closeOnSignal } from "../close-on-signal.ts";
import { CliError, isListenFailure, sanitizeInline } from "../failure.ts";
import { createServerOriginGate, dialableOrigin, secureDevframeDir, unbracketHost } from "../host.ts";
import { mcpAuthorization } from "../mcp-authorization.ts";
import { sayIndexFromCache, startSessionIndex } from "../ui/index-progress.ts";
import * as ui from "../ui/terminal.ts";

export interface DevInput {
  initial: { kind: "browser" } | { kind: "launch"; target: SessionTarget; label: string } | { kind: "pick" };
  port: number | undefined;
  host: string;
  open: boolean;
  auth: boolean;
  mcp: { enabled: false } | { enabled: true; token: { source: "env" | "generated"; value: string } };
  index: { enabled: false } | { enabled: true; contentIndex: boolean };
  redacts: boolean;
}

/** @internal */
export const sanitizeAuthBannerInfo = (info: AuthBannerInfo): AuthBannerInfo =>
  info.requester
    ? { ...info, requester: { ua: sanitizeInline(info.requester.ua), origin: sanitizeInline(info.requester.origin) } }
    : info;

/** @internal */
export function resolveAuthBannerUrl(resolvedOrigin: string, host: string): string {
  try {
    const parsed = new URL(resolvedOrigin);
    return `${dialableOrigin(host, parsed.port === "" ? 80 : Number(parsed.port), parsed.origin).replace(/\/$/, "")}${BASE_PATH}`;
  } catch {
    return resolvedOrigin;
  }
}

function createDevAuth(
  base: DevframeDefinition,
  host: string
): { definition: DevframeDefinition; auth: DevframeAuthHandler } {
  const baseBanner = createAuthBanner();
  let inner: DevframeAuthHandler | undefined;
  const active = (): DevframeAuthHandler => {
    if (!inner) {
      throw new Error("Estela interactive auth accessed before server setup completed");
    }
    return inner;
  };
  return {
    definition: {
      ...base,
      async setup(ctx, info) {
        await base.setup(ctx, info);
        inner = createInteractiveAuth(ctx, {
          serverUrl: () => resolveAuthBannerUrl(ctx.host.resolveOrigin(), host),
          banner: (b) => baseBanner(sanitizeAuthBannerInfo(b))
        });
      }
    },
    auth: {
      get rpcFunctions() {
        return active().rpcFunctions;
      },
      authorize: (m, s) => active().authorize(m, s),
      onConnect: (c, s) => active().onConnect(c, s),
      printBanner: () => active().printBanner(),
      buildOpenUrl: (url) => active().buildOpenUrl?.(url) ?? url
    }
  };
}

async function loadShown(openFn: () => Promise<OpenedSession>, label: string): Promise<OpenedSession> {
  const loading = ui.startLoad();
  try {
    const opened = await openFn();
    loading.stop(opened.trace.events.length);
    return opened;
  } catch (cause) {
    loading.cancel();
    throw new CliError({ kind: "session", action: "load", label, cause });
  }
}

/** @internal */
export const discoveredForPick = (catalog: Pick<SessionCatalog, "discovered">): Promise<void> =>
  catalog.discovered().catch((cause) => {
    throw new CliError({ kind: "index", cause });
  });

/** @internal */
export async function withoutListenDiagnostic<T>(
  run: (onListening: () => void) => Promise<T>,
  isExpectedListenError: (cause: unknown) => boolean
): Promise<T> {
  const originalWarn = console.warn;
  const held: unknown[][] = [];
  let restored = false;
  const restore = (): void => {
    if (!restored) {
      restored = true;
      console.warn = originalWarn;
    }
  };
  console.warn = (...args: unknown[]) => {
    if (typeof args[0] === "string" && stripVTControlCharacters(args[0]).trimStart().startsWith("[DF0052]")) {
      held.push(args);
    } else {
      Reflect.apply(originalWarn, console, args);
    }
  };
  let caughtListenError = false;
  try {
    return await run(restore);
  } catch (cause) {
    caughtListenError = isExpectedListenError(cause);
    throw cause;
  } finally {
    restore();
    if (!caughtListenError) {
      for (const args of held) {
        Reflect.apply(originalWarn, console, args);
      }
    }
  }
}

export async function runDev(input: DevInput, packageVersion: string): Promise<void> {
  ui.sayStart(packageVersion);
  if (!input.auth) {
    ui.sayWarning(
      "Warning: --no-auth disables the one-time auth code; any process or script on this origin can read loaded sessions."
    );
  }
  const server = createEstelaServer({
    catalog: { index: input.index.enabled, contentIndex: input.index.enabled ? input.index.contentIndex : false },
    launch: input.initial.kind === "launch" ? input.initial.target : undefined,
    redacts: input.redacts,
    log: ui.sayStoreWarning
  });
  const stopClosing = closeOnSignal(() => server.close());
  const catalog = server.catalog!;
  if (catalog.indexUnavailable) {
    ui.sayWarning(`Session index unavailable: ${catalog.indexUnavailable}; running without it`);
  }
  try {
    let readyTraceId: string | undefined;
    if (input.initial.kind === "launch") {
      readyTraceId = (await loadShown(async () => (await server.openLaunch())!, input.initial.label)).traceId;
    }
    const indexing = startSessionIndex();
    try {
      await catalog.start((agents) => {
        if (!catalog.startedFromIndex) {
          indexing.tick(agents);
        }
      });
      if (catalog.startedFromIndex) {
        sayIndexFromCache((await catalog.listSessions()).agents.map((a) => ({ name: a.displayName, count: a.count })));
      } else {
        indexing.finish();
      }
    } catch (cause) {
      indexing.cancel();
      throw new CliError({ kind: "index", cause });
    }
    ui.sayUnreadableRoots(catalog, (root) =>
      ui.sayWarning(`Session folder unreadable: ${ui.unreadableRootLine(root)}`)
    );
    if (input.initial.kind === "pick") {
      await discoveredForPick(catalog);
      const choices = catalog.pickChoices();
      if (choices.length === 0) {
        throw new CliError({ kind: "no-sessions" });
      }
      const picked = await ui.pickSession(choices);
      if (picked === undefined) {
        throw new CliError({ kind: "cancelled" });
      }
      readyTraceId = (await loadShown(() => server.open(picked), "the picked session")).traceId;
    }
    if (input.auth) {
      await secureDevframeDir(homeDir(), ui.sayWarning);
    }
    const originGate = createServerOriginGate(input.host);
    const authSetup: { definition: DevframeDefinition; auth: false | DevframeAuthHandler } = input.auth
      ? createDevAuth(server.definition, input.host)
      : { definition: server.definition, auth: false };
    await withoutListenDiagnostic(
      (onListening) =>
        createDevServer(authSetup.definition, {
          host: unbracketHost(input.host),
          port: input.port,
          mcp: input.mcp.enabled
            ? {
                exposeSharedState: false,
                authorization: mcpAuthorization(input.mcp.token.value),
                allowedOrigins: false
              }
            : false,
          auth: authSetup.auth,
          allowedOrigins: originGate.registry,
          openBrowser: false,
          async onReady({ origin, port }) {
            onListening();
            originGate.setPort(port);
            const base = `${dialableOrigin(input.host, port, origin).replace(/\/$/, "")}${BASE_PATH}`;
            if (input.mcp.enabled) {
              ui.sayMcpRoute(
                `${base}__mcp`,
                input.mcp.token.source === "generated" ? input.mcp.token.value : undefined
              );
            }
            ui.sayReady(readyTraceId ? `${base}#/s/${readyTraceId}` : `${base}#/`);
            if (input.open) {
              const target = readyTraceId ? `${base}?s=${encodeURIComponent(readyTraceId)}` : base;
              await open(input.auth ? buildOtpAuthUrl(target) : target).catch(() => {});
            }
          }
        }),
      isListenFailure
    );
  } catch (cause) {
    stopClosing();
    server.close();
    if (cause instanceof CliError) {
      throw cause;
    }
    if (isListenFailure(cause)) {
      throw new CliError({ kind: "listen", host: input.host, port: input.port, cause });
    }
    throw cause;
  }
}

export const generateMcpToken = (): string => randomBytes(32).toString("base64url");
