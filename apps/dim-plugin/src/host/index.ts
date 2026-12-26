import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import process from "node:process";
import { definePlugin } from "@arcships/rutis";
import { buildReport, injectReportData, reportFilename, TraceIds, type EventDetail } from "@rivus/estela-core";
import { fitView, fold, summaryOf, VIEW_BUDGET_BYTES, type Trace } from "@rivus/estela-kernel";
import { serverRedaction, type HomeRedaction } from "@rivus/estela-server/redact";
import * as z from "zod/mini";
import {
  toJsonSafeObject,
  translateDimTimeline,
  type BridgeJsonValue,
  type DimBranchEvent,
  type DimSessionConfig
} from "./translate.ts";

/** `true` in `dist/host.mjs` (`define` in `vite.config.ts`); undeclared when Node runs `src/` directly. */
declare const ESTELA_DIM_BUNDLE: true;

const [VIEW_METHOD, EVENT_METHOD, REPORT_METHOD] = [
  "session.estela.view",
  "session.estela.event",
  "session.estela.report"
] as const;
const [PAGE_LIMIT, MAX_CACHE, VIEW_BYTES] = [256, 4, VIEW_BUDGET_BYTES - 64 * 1024];
const nonEmpty = z.string().check(z.minLength(1));
const viewParamsSchema = z.object({
  sessionId: nonEmpty,
  branchId: z.optional(nonEmpty),
  sinceTraceId: z.optional(nonEmpty)
});
const eventParamsSchema = z.object({
  sessionId: nonEmpty,
  branchId: z.optional(nonEmpty),
  traceId: nonEmpty,
  id: nonEmpty
});
const reportParamsSchema = z.object({
  sessionId: nonEmpty,
  branchId: z.optional(nonEmpty),
  traceId: nonEmpty,
  locale: z.optional(z.enum(["en", "zh-CN"]))
});

/** @internal */
export interface DimStoredBranch {
  readonly info: {
    readonly id: string;
    readonly parent?: string | null;
    readonly branch_point?: number | bigint | null;
  };
}
/** @internal */
export interface DimReadSegment {
  readonly branchId: string;
  readonly from: number | bigint;
  readonly through: number | bigint;
  readonly storedThrough: number | bigint;
  readonly tail: DimBranchEvent[];
}
/** @internal */
export interface DimTimelineStore {
  head(request: { sessionId: string; branchId: string }): Promise<number | bigint>;
  branches?(request: { sessionId: string }): Promise<DimStoredBranch[]>;
  query(request: {
    scope: { key: { sessionId: string; branchId: string }; through: number | bigint; segments: DimReadSegment[] };
    query: { select: { kind: "events" } };
    page: { limit: number; after?: { binding: string; keys: unknown[] } | null };
  }): Promise<{
    result:
      | {
          kind: "events";
          events: Array<{
            group: unknown[];
            position: { branch_id: string; sequence: number | bigint };
            event: DimBranchEvent;
          }>;
        }
      | { kind: "rows" | "count" | "exists"; [key: string]: unknown };
    next?: { binding: string; keys: unknown[] } | null;
  }>;
  sessionConfig(request: { sessionId: string }): Promise<DimSessionConfig | null>;
}
/** @internal */
export interface DimMethodDecl {
  name: string;
  mutating: boolean;
  interruption: "report" | "cancel" | "ignore";
  progress: boolean;
}
/** @internal */
export interface DimMethodCall {
  callId: string;
  method: string;
  params: BridgeJsonValue;
}
/** @internal */
export type DimMethodReply = { kind: "value"; value?: BridgeJsonValue } | { code: string; message: string };
/** @internal */
export interface DimSessionMethods {
  register(
    namespace: string,
    declarations: DimMethodDecl[],
    call: (arg: DimMethodCall) => DimMethodReply | Promise<DimMethodReply>
  ): Promise<void>;
}

interface Snapshot {
  readonly traceId: string;
  readonly sessionId: string;
  readonly branchId: string;
  readonly trace: Trace;
  readonly rawById: ReadonlyMap<string, unknown>;
  readonly ids: TraceIds | undefined;
}
interface Runtime {
  readonly alwaysRedact: HomeRedaction;
  readonly liveRedact: HomeRedaction | undefined;
  readonly cache: Map<string, Snapshot>;
  shellPromise: Promise<string> | undefined;
}

const toHead = (v: number | bigint | null | undefined) =>
  v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0;
const defaultReadShell = () =>
  readFile(
    new URL(
      typeof ESTELA_DIM_BUNDLE !== "undefined" ? "./report-shell.html" : "../../dist/report-shell.html",
      import.meta.url
    ),
    "utf8"
  );

function putSnapshot(cache: Map<string, Snapshot>, snap: Snapshot): void {
  cache.delete(snap.traceId);
  cache.set(snap.traceId, snap);
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
}

function getSnapshot(
  rt: Runtime,
  d: { readonly sessionId: string; readonly branchId?: string | undefined; readonly traceId: string }
): Snapshot | { code: string; message: string } {
  const snap = rt.cache.get(d.traceId);
  return snap && snap.sessionId === d.sessionId && snap.branchId === (d.branchId ?? "main")
    ? snap
    : { code: "estela/unknown-trace", message: "unknown trace snapshot; reload the view" };
}

function eventDetail(snap: Snapshot, recordedId: string): EventDetail | undefined {
  const event = snap.trace.events.find((e) => e.id === recordedId);
  if (!event) {
    return undefined;
  }
  return snap.rawById.has(recordedId)
    ? { ...event, originalStatus: "available", original: snap.rawById.get(recordedId) }
    : { ...event, originalStatus: "unavailable", reason: "original event not cached" };
}

async function resolveBranchScope(store: DimTimelineStore, sessionId: string, branchId: string) {
  const [rawHead, branches] = await Promise.all([
    store.head({ sessionId, branchId }),
    store.branches ? store.branches({ sessionId }) : Promise.resolve([])
  ]);
  const head = toHead(rawHead);
  const byId = new Map(branches.map((b) => [b.info.id, b.info]));
  const ancestors: Array<{ branchId: string; cut: number }> = [];
  const visited = new Set<string>([branchId]);
  for (let cur = byId.get(branchId); cur?.parent && !visited.has(cur.parent); cur = byId.get(cur.parent)) {
    visited.add(cur.parent);
    ancestors.push({ branchId: cur.parent, cut: toHead(cur.branch_point) });
  }
  ancestors.reverse();
  const segments: DimReadSegment[] = ancestors
    .filter((a) => a.cut > 0)
    .map((a) => ({ branchId: a.branchId, from: 1, through: a.cut, storedThrough: a.cut, tail: [] }));
  if (head > 0) {
    segments.push({ branchId, from: 1, through: head, storedThrough: head, tail: [] });
  }
  if (segments.length === 0) {
    return undefined;
  }
  const traceId = createHash("sha256")
    .update(JSON.stringify([sessionId, branchId, head, segments.map((s) => [s.branchId, s.through])]))
    .digest("hex")
    .slice(0, 24);
  return { traceId, through: head, segments };
}

async function handleView(store: DimTimelineStore, rt: Runtime, params: unknown): Promise<DimMethodReply> {
  const parsed = z.safeParse(viewParamsSchema, params);
  if (!parsed.success) {
    return { code: "estela/invalid-params", message: "invalid parameters for session.estela.view" };
  }
  const { sessionId, sinceTraceId } = parsed.data;
  const branchId = parsed.data.branchId ?? "main";
  const scope = await resolveBranchScope(store, sessionId, branchId);
  if (!scope) {
    return { code: "estela/no-log", message: "this session has no timeline events yet" };
  }
  const cached = rt.cache.get(scope.traceId);
  if (sinceTraceId === scope.traceId && cached && cached.sessionId === sessionId && cached.branchId === branchId) {
    putSnapshot(rt.cache, cached);
    return { kind: "value", value: { unchanged: true, traceId: scope.traceId } };
  }
  const rawEvents: DimBranchEvent[] = [];
  let after: { binding: string; keys: unknown[] } | null | undefined = null;
  for (;;) {
    const page = await store.query({
      scope: { key: { sessionId, branchId }, through: scope.through, segments: scope.segments },
      query: { select: { kind: "events" } },
      page: { limit: PAGE_LIMIT, after }
    });
    if (page.result.kind === "events") {
      rawEvents.push(...page.result.events.map((i) => i.event));
    }
    if (page.next == null) {
      break;
    }
    after = page.next;
  }
  const sessionConfig = await store.sessionConfig({ sessionId }).catch(() => null);
  const { trace, rawById } = translateDimTimeline(rawEvents, { sessionId, sessionConfig });
  const ids = rt.liveRedact ? new TraceIds(trace, (id) => rt.liveRedact!.text(id) === id) : undefined;
  putSnapshot(rt.cache, { traceId: scope.traceId, sessionId, branchId, trace, rawById, ids });
  const shown = ids ? ids.shown(trace) : trace;
  const fitted = fitView(rt.liveRedact ? rt.liveRedact.value(shown) : shown, { maxBytes: VIEW_BYTES });
  const summary = rt.liveRedact ? rt.liveRedact.value(summaryOf(fold(trace))) : summaryOf(fold(trace));
  return {
    kind: "value",
    value: toJsonSafeObject({
      kind: "full",
      traceId: scope.traceId,
      trace: fitted.trace,
      summary,
      bytes: fitted.bytes,
      revision: scope.through
    })
  };
}

function handleEvent(rt: Runtime, params: unknown): DimMethodReply {
  const parsed = z.safeParse(eventParamsSchema, params);
  if (!parsed.success) {
    return { code: "estela/invalid-params", message: "invalid parameters for session.estela.event" };
  }
  const snap = getSnapshot(rt, parsed.data);
  if ("code" in snap) {
    return snap;
  }
  const recordedId = snap.ids?.isShown(parsed.data.id) ? snap.ids.findEvent(parsed.data.id) : parsed.data.id;
  const detail = recordedId === undefined ? undefined : eventDetail(snap, recordedId);
  if (!detail) {
    return { code: "estela/not-found", message: "event not found in trace snapshot" };
  }
  const shown = snap.ids ? snap.ids.eventShown(detail) : detail;
  return { kind: "value", value: toJsonSafeObject(rt.liveRedact ? rt.liveRedact.value(shown) : shown) };
}

async function handleReport(rt: Runtime, params: unknown, readShell: () => Promise<string>): Promise<DimMethodReply> {
  const parsed = z.safeParse(reportParamsSchema, params);
  if (!parsed.success) {
    return { code: "estela/invalid-params", message: "invalid parameters for session.estela.report" };
  }
  const snap = getSnapshot(rt, parsed.data);
  if ("code" in snap) {
    return snap;
  }
  rt.shellPromise ??= readShell().catch((error: unknown) => {
    rt.shellPromise = undefined;
    throw error;
  });
  const [shellHtml, report] = await Promise.all([
    rt.shellPromise,
    buildReport({
      trace: snap.trace,
      full: async (ids) => ids.map((id) => eventDetail(snap, id)).filter((e): e is EventDetail => e !== undefined),
      redact: rt.alwaysRedact,
      locale: parsed.data.locale
    })
  ]);
  return {
    kind: "value",
    value: toJsonSafeObject({
      filename: reportFilename(report.trace.session.id),
      html: injectReportData(shellHtml, report),
      truncated: report.truncated,
      events: report.events.length,
      total: report.total
    })
  };
}

/** Creates the Dim session part that serves Estela trace views, event details, and redacted reports. */
export function createSessionPart(opts: { readonly readReportShell?: () => Promise<string> } = {}) {
  const readShell = opts.readReportShell ?? defaultReadShell;
  return definePlugin({
    name: "EstelaSessionPart",
    inject: ["timelineStore", "sessionMethods"],
    async apply(ctx): Promise<void> {
      const [store, methods] = [
        ctx.use<DimTimelineStore>("timelineStore"),
        ctx.use<DimSessionMethods>("sessionMethods")
      ];
      const alwaysRedact = serverRedaction(homedir());
      const rt: Runtime = {
        alwaysRedact,
        liveRedact: process.env.ESTELA_REDACT === "0" ? undefined : alwaysRedact,
        cache: new Map(),
        shellPromise: undefined
      };
      await methods.register(
        "session.estela",
        [VIEW_METHOD, EVENT_METHOD, REPORT_METHOD].map((name) => ({
          name,
          mutating: false,
          interruption: "report" as const,
          progress: false
        })),
        async (call: DimMethodCall): Promise<DimMethodReply> => {
          try {
            if (call.method === VIEW_METHOD) {
              return await handleView(store, rt, call.params);
            }
            if (call.method === EVENT_METHOD) {
              return handleEvent(rt, call.params);
            }
            if (call.method === REPORT_METHOD) {
              return await handleReport(rt, call.params, readShell);
            }
            return { code: "estela/unknown-method", message: `unknown method: ${call.method}` };
          } catch (error) {
            return {
              code: "estela/failed",
              message: rt.alwaysRedact.text(error instanceof Error ? error.message : String(error))
            };
          }
        }
      );
    }
  });
}

export default definePlugin({
  name: "EstelaDimPlugin",
  inject: ["partRegistry"],
  async apply(ctx): Promise<void> {
    await ctx
      .use<{ registerDefinition(scope: "session", name: string, definition: unknown): Promise<void> }>("partRegistry")
      .registerDefinition("session", "EstelaSessionPart", createSessionPart());
  }
});
