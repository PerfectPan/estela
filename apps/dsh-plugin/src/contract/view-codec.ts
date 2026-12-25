import type { EventDetail, TraceViewAppend, TraceViewResult } from "@rivus/estela-core";
import {
  isTrace,
  laneSchema,
  skippedEntrySchema,
  traceEventSchema,
  traceSessionSchema,
  viewInfoSchema
} from "@rivus/estela-kernel";
import * as z from "zod/mini";
import { reportExportPayloadSchema, type ReportExportPayload } from "./channel.ts";

interface EncodedTraceView {
  readonly encoding: "gzip-base64";
  readonly data: string;
}
interface EncodedEventDetail extends EncodedTraceView {
  readonly originalUnavailable?: true;
}

export type TraceViewPayload = TraceViewResult | TraceViewAppend | EncodedTraceView;
export type EventDetailPayload = EventDetail | EncodedEventDetail;

const nonEmpty = z.string().check(z.minLength(1));
export const encodedTraceViewSchema = z.object({ encoding: z.literal("gzip-base64"), data: nonEmpty });
export const encodedEventDetailSchema = z.object({
  encoding: z.literal("gzip-base64"),
  data: nonEmpty,
  originalUnavailable: z.optional(z.literal(true))
});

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

/** @internal */
export function isTraceViewResult(value: unknown): value is TraceViewResult {
  const p = z.safeParse(viewEnvelopeSchema, value);
  return p.success && isTrace(p.data.trace);
}
/** @internal */
export const isTraceViewAppend = (v: unknown): v is TraceViewAppend => z.safeParse(viewAppendSchema, v).success;
const isEventDetail = (v: unknown): v is EventDetail =>
  z.safeParse(traceEventSchema, v).success && z.safeParse(eventOriginalSchema, v).success;
const isViewOrDelta = (v: unknown): v is TraceViewResult | TraceViewAppend =>
  isTraceViewAppend(v) || isTraceViewResult(v);

export const isUnavailableEventPayload = (p: EventDetailPayload): boolean =>
  "encoding" in p ? p.originalUnavailable === true : p.originalStatus === "unavailable";

export const traceViewBoundarySchema = z.custom<TraceViewResult>(isTraceViewResult);
export const traceViewAppendBoundarySchema = z.custom<TraceViewAppend>(isTraceViewAppend);
export const eventDetailBoundarySchema = z.custom<EventDetail>(isEventDetail);

async function decodeWith<T>(
  payload: unknown,
  guard: (v: unknown) => v is T,
  msg: string,
  schema: typeof encodedTraceViewSchema | typeof encodedEventDetailSchema = encodedTraceViewSchema
): Promise<T> {
  const encoded = z.safeParse(schema, payload);
  let raw = payload;
  if (encoded.success) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("this browser does not support DecompressionStream to decode Estela views");
    }
    const bytes = Uint8Array.from(atob(encoded.data.data), (ch) => ch.charCodeAt(0));
    raw = JSON.parse(
      await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    );
  }
  if (!guard(raw)) {
    throw new Error(msg);
  }
  return raw;
}

export const decodeTraceView = (p: unknown): Promise<TraceViewResult> =>
  decodeWith(p, isTraceViewResult, "invalid trace view payload");
export const decodeTraceViewOrDelta = (p: unknown): Promise<TraceViewResult | TraceViewAppend> =>
  decodeWith(p, isViewOrDelta, "invalid trace view payload");
export const decodeEventDetail = (p: unknown): Promise<EventDetail> =>
  decodeWith(p, isEventDetail, "invalid trace event payload", encodedEventDetailSchema);

export function decodeReportExport(payload: unknown): ReportExportPayload {
  const parsed = z.safeParse(reportExportPayloadSchema, payload);
  if (!parsed.success) {
    throw new Error("invalid report export payload");
  }
  return parsed.data;
}
