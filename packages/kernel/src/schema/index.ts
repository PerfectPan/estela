import * as z from "zod/mini";
import { traceSchema, type Trace } from "./types.ts";

export { laneSchema, skippedEntrySchema, TRACE_SCHEMA, traceEventBodySchema, traceEventSchema } from "./types.ts";
export { traceSchema, traceSessionSchema, viewInfoSchema } from "./types.ts";
export type { ContextSlot, ContextSlotName, ContextTokens, EventOf, EventSlot, PromptSlot } from "./types.ts";
export type { ReconstructResult, SkippedEntry, Trace, TraceEvent, TraceEventPayloads } from "./types.ts";
export type { TracePromptSnapshotPayload, TraceSession, TruncatedPath, ViewInfo } from "./types.ts";

/** Guard keeping input identity and key order (schemas have no defaults or transforms). */
export const isTrace = (value: unknown): value is Trace => z.safeParse(traceSchema, value).success;

export function firstIssue(error: z.core.$ZodError): string {
  const issue = error.issues[0];
  if (!issue) {
    return "invalid input";
  }
  return issue.path.length > 0 ? `${issue.path.map(String).join(".")}: ${issue.message}` : issue.message;
}

export function assertTrace(value: unknown, context: string): asserts value is Trace {
  const parsed = z.safeParse(traceSchema, value);
  if (!parsed.success) {
    throw new TypeError(`${context}: ${firstIssue(parsed.error)}`);
  }
}
