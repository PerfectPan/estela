import type { ExpectedSnapshot, ReportLocale, ResolvedSession } from "@rivus/estela-core";
import { compact } from "@rivus/estela-kernel";
import * as z from "zod/mini";
import { reportExportPayloadSchema, type ReportExportPayload } from "../../contract/channel.ts";
import * as vc from "../../contract/view-codec.ts";

export interface LoadedView {
  readonly value: vc.TraceViewPayload;
  readonly watchedFiles?: readonly string[];
  readonly unavailableLanes?: readonly string[];
}
export interface LoadViewOptions {
  readonly sinceTraceId?: string;
  readonly signal?: AbortSignal;
}
export interface PluginStore {
  cachedKeys(): string[];
  isCached?(key: string): Promise<boolean>;
  loadView(traceId: string, options?: LoadViewOptions): Promise<LoadedView>;
  event(traceId: string, id: string): Promise<vc.EventDetailPayload>;
  report(traceId: string, locale: ReportLocale | undefined, templateHtml: string): Promise<ReportExportPayload>;
}

export const WORKER_MARKER = "@rivus/dsh-estela/trace-worker";
export const workerBootstrapSchema = z.object({
  marker: z.literal(WORKER_MARKER),
  redacts: z.boolean(),
  home: z.optional(z.string())
});
export type WorkerBootstrap = z.output<typeof workerBootstrapSchema>;

const str = z.string();
const strs = z.array(str);
const stampSchema = z.object({ size: z.number(), mtimeMs: z.number() });
const expectSchema = z.object({
  primary: stampSchema,
  files: z.optional(
    z.array(
      z.discriminatedUnion("state", [
        z.object({ path: str, state: z.literal("present"), stamp: stampSchema }),
        z.object({ path: str, state: z.literal("absent") })
      ])
    )
  )
});
const sessionSchema = z.object({
  key: str,
  target: z.object({ path: str, sessionId: z.optional(str) }),
  expect: z.optional(expectSchema)
});

const req = <const T extends string, S extends Record<string, z.ZodMiniType>>(type: T, shape: S) =>
  z.object({ type: z.literal(type), reqId: z.int(), ...shape });
const res = <const T extends string, S extends Record<string, z.ZodMiniType>>(type: T, shape: S) =>
  z.object({ type: z.literal(type), reqId: z.int(), cachedKeys: strs, ...shape });

export const workerRequestSchema = z.discriminatedUnion("type", [
  req("view", { traceId: str, session: sessionSchema, sinceTraceId: z.optional(str) }),
  req("cancel", {}),
  req("event", { traceId: str, id: str, session: sessionSchema }),
  req("report", {
    traceId: str,
    locale: z.optional(z.enum(["en", "zh-CN"])),
    templateHtml: str,
    session: sessionSchema
  }),
  req("has-cache", { key: str })
]);
export type WorkerRequest = z.output<typeof workerRequestSchema>;

const viewPayload = z.union([vc.encodedTraceViewSchema, vc.traceViewBoundarySchema, vc.traceViewAppendBoundarySchema]);
const eventPayload = z.union([vc.encodedEventDetailSchema, vc.eventDetailBoundarySchema]);

export const workerResponseSchema = z.discriminatedUnion("type", [
  res("view-ok", { value: viewPayload, watchedFiles: z.optional(strs), unavailableLanes: z.optional(strs) }),
  res("event-ok", { value: eventPayload }),
  res("report-ok", { value: reportExportPayloadSchema }),
  res("has-cache-ok", { cached: z.boolean() }),
  res("error", { name: str, message: str })
]);
export type WorkerResponse = z.output<typeof workerResponseSchema>;

const cloneExpect = (e: ExpectedSnapshot): z.output<typeof expectSchema> => ({
  primary: { size: e.primary.size, mtimeMs: e.primary.mtimeMs },
  ...(e.files
    ? {
        files: e.files.map((f) =>
          f.state === "present"
            ? { path: f.path, state: "present" as const, stamp: { size: f.stamp.size, mtimeMs: f.stamp.mtimeMs } }
            : { path: f.path, state: "absent" as const }
        )
      }
    : {})
});

export const cloneResolvedSession = (s: ResolvedSession): z.output<typeof sessionSchema> =>
  compact({
    key: s.key,
    target: compact({ path: s.target.path, sessionId: s.target.sessionId }),
    expect: s.expect ? cloneExpect(s.expect) : undefined
  });
