import {
  isTrace,
  laneSchema,
  skippedEntrySchema,
  traceEventSchema,
  traceSessionSchema,
  viewInfoSchema
} from "@rivus/estela-kernel";
import * as z from "zod/mini";
import type { EventDetail, TraceViewResult } from "./store/types.ts";
import type { TraceViewAppend } from "./trace/view-delta.ts";

export const reportExportPayloadSchema = z.object({
  filename: z.string().check(z.minLength(1)),
  html: z.string().check(z.minLength(1)),
  truncated: z.boolean(),
  events: z.int(),
  total: z.int()
});

export type ReportExportPayload = z.output<typeof reportExportPayloadSchema>;

const viewEnvelopeSchema = z.object({
  kind: z.literal("full"),
  traceId: z.string(),
  bytes: z.number(),
  summary: z.looseObject({}),
  trace: z.unknown(),
  revision: z.optional(z.number())
});

const viewAppendSchema = z.object({
  kind: z.literal("append"),
  traceId: z.string(),
  baseRevision: z.number(),
  revision: z.number(),
  events: z.array(traceEventSchema),
  session: traceSessionSchema,
  agents: z.array(laneSchema),
  skipped: z.array(skippedEntrySchema),
  sourceFiles: z.array(z.string()),
  view: z.optional(viewInfoSchema),
  summary: z.looseObject({}),
  bytes: z.number()
});

const eventOriginalSchema = z.discriminatedUnion("originalStatus", [
  z.object({ originalStatus: z.literal("unavailable"), reason: z.string() }),
  z.object({ originalStatus: z.literal("available") })
]);

export function isTraceViewResult(value: unknown): value is TraceViewResult {
  const parsed = z.safeParse(viewEnvelopeSchema, value);
  return parsed.success && isTrace(parsed.data.trace);
}

export const isTraceViewAppend = (value: unknown): value is TraceViewAppend =>
  z.safeParse(viewAppendSchema, value).success;

export const isEventDetail = (value: unknown): value is EventDetail =>
  z.safeParse(traceEventSchema, value).success && z.safeParse(eventOriginalSchema, value).success;

export function decodeReportExport(payload: unknown): ReportExportPayload {
  const parsed = z.safeParse(reportExportPayloadSchema, payload);
  if (!parsed.success) {
    throw new Error("invalid report export payload");
  }
  return parsed.data;
}
