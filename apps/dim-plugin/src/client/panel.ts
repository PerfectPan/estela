import { decodeReportExport, isEventDetail, isTraceViewResult, type TraceViewResult } from "@rivus/estela-core";
import {
  defineEstelaWorkspace,
  ESTELA_WORKSPACE_TAG,
  NoLogError,
  StaleError,
  type WorkspaceSource
} from "@rivus/estela-web/embed";
import * as z from "zod/mini";

/** @internal */
export interface PanelActivity {
  readonly branch: Readonly<{ running: boolean; stopping: boolean }>;
  readonly sessionRunning: boolean;
}
/** @internal */
export interface PanelEnvironment {
  readonly sessionId: string;
  readonly branchId: string;
  readonly theme: "light" | "dark";
  readonly locale: string;
}
/** @internal */
export interface PanelContext {
  readonly signal: AbortSignal;
  readonly environment: PanelEnvironment;
  observeEnvironment(listener: (value: PanelEnvironment) => void): () => void;
  readonly services: {
    readonly session?: { readonly state?: { observe(listener: (value: PanelActivity) => void): () => void } };
  };
  readonly methods: {
    readonly "session.estela.view": (input: Record<string, unknown>) => Promise<unknown>;
    readonly "session.estela.event": (input: Record<string, unknown>) => Promise<unknown>;
    readonly "session.estela.report": (input: Record<string, unknown>) => Promise<unknown>;
  };
}

type WorkspaceEmbedElement = HTMLElement & { source?: WorkspaceSource };
const PANEL_CSS =
  ":host { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; }\nestela-workspace { display: block; flex: 1; width: 100%; height: 100%; min-height: 0; }";
const rpcErrorSchema = z.object({ code: z.nullish(z.string()), message: z.nullish(z.string()) });
const unchangedViewSchema = z.object({ unchanged: z.literal(true), traceId: z.string().check(z.minLength(1)) });

function decodeView(value: unknown): TraceViewResult | undefined {
  if (z.safeParse(unchangedViewSchema, value).success) {
    return undefined;
  }
  if (!isTraceViewResult(value)) {
    throw new Error("invalid trace view payload from Dim host");
  }
  return value;
}

function rethrowMapped(error: unknown): never {
  const parsed = z.safeParse(rpcErrorSchema, error);
  const [code, message] = parsed.success
    ? [parsed.data.code ?? undefined, parsed.data.message ?? undefined]
    : [undefined, undefined];
  if (code === "estela/no-log" || (message?.includes("estela/no-log") ?? false)) {
    throw new NoLogError(message || "this session has no timeline events yet");
  }
  if (code === "estela/unknown-trace" || (message?.includes("estela/unknown-trace") ?? false)) {
    throw new StaleError(message || "unknown trace snapshot; reload the view");
  }
  throw error instanceof Error ? error : new Error(message || code || String(error));
}

function applyEnvironment(el: WorkspaceEmbedElement, env: PanelEnvironment): void {
  if (el.getAttribute("data-theme") !== env.theme) {
    el.setAttribute("data-theme", env.theme);
  }
  const lang = env.locale.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
  if (el.getAttribute("lang") !== lang) {
    el.setAttribute("lang", lang);
  }
}

function downloadHtml(doc: Document, filename: string, html: string): void {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const a = doc.createElement("a");
  Object.assign(a, { href: url, download: filename, rel: "noopener", hidden: true });
  doc.body.append(a);
  try {
    a.click();
  } finally {
    a.remove();
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

function createDimSource(context: PanelContext, doc: Document): WorkspaceSource {
  const invoke = async (method: keyof PanelContext["methods"], input: Record<string, unknown>) => {
    try {
      return await context.methods[method](input);
    } catch (error) {
      rethrowMapped(error);
    }
  };
  const state = context.services.session?.state;
  return {
    open: async () => {
      const view = decodeView(await invoke("session.estela.view", {}));
      if (!view) {
        throw new Error("unexpected unchanged response when opening trace view");
      }
      return view;
    },
    refresh: async (current) => decodeView(await invoke("session.estela.view", { sinceTraceId: current.traceId })),
    event: async (traceId, id) => {
      const detail = await invoke("session.estela.event", { traceId, id });
      if (!isEventDetail(detail)) {
        throw new Error("invalid trace event payload from Dim host");
      }
      return detail;
    },
    async exportReport(traceId, locale) {
      const payload = decodeReportExport(await invoke("session.estela.report", { traceId, locale }));
      downloadHtml(doc, payload.filename, payload.html);
      return { filename: payload.filename, truncated: payload.truncated, events: payload.events, total: payload.total };
    },
    subscribe: state
      ? (onUpdate: () => void) =>
          state.observe((a) => {
            if (!context.signal.aborted && !a.branch.running) {
              onUpdate();
            }
          })
      : undefined
  };
}

export function mount(root: ShadowRoot, context: PanelContext): () => void {
  defineEstelaWorkspace();
  const doc = root.ownerDocument;
  const style = doc.createElement("style");
  style.textContent = PANEL_CSS;
  // Known tag registered by defineEstelaWorkspace(); avoids Illegal constructor when hot-reloading panel.js.
  const el = doc.createElement(ESTELA_WORKSPACE_TAG) as WorkspaceEmbedElement;
  let bound = { sessionId: context.environment.sessionId, branchId: context.environment.branchId };
  applyEnvironment(el, context.environment);
  el.source = createDimSource(context, doc);
  root.replaceChildren(style, el);
  const stopEnv = context.observeEnvironment((env) => {
    if (context.signal.aborted) {
      return;
    }
    applyEnvironment(el, env);
    if (env.sessionId !== bound.sessionId || env.branchId !== bound.branchId) {
      bound = { sessionId: env.sessionId, branchId: env.branchId };
      el.source = createDimSource(context, doc);
    }
  });
  return () => {
    stopEnv();
    root.replaceChildren();
  };
}
