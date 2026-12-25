import type { SessionSummary } from "@rivus/agent-kit/transcript";
import { REPORT_ELEMENT_ID, type ReportTrace } from "@rivus/estela-core";
import { firstIssue, traceEventBodySchema, traceSchema } from "@rivus/estela-kernel";
import * as z from "zod/mini";
import { LOCALES } from "@/i18n/locale.ts";

const sessionSummarySchema = z.object({
  turns: z.optional(z.number()),
  requests: z.optional(z.number()),
  inputTokens: z.optional(z.number()),
  outputTokens: z.optional(z.number()),
  tokensPerSecond: z.optional(z.number()),
  durationMs: z.optional(z.number()),
  compactions: z.optional(z.number()),
  subagents: z.optional(z.number()),
  failedTools: z.optional(z.number()),
  contextShape: z.optional(z.array(z.number()))
}) satisfies z.ZodMiniType<SessionSummary, SessionSummary>;

const eventDetailSchema = z.intersection(
  traceEventBodySchema,
  z.discriminatedUnion("originalStatus", [
    z.object({ originalStatus: z.literal("available"), original: z.optional(z.unknown()) }),
    z.object({ originalStatus: z.literal("unavailable"), reason: z.string() })
  ])
);

/** @internal */
export const reportTraceSchema = z.object({
  trace: traceSchema,
  summary: sessionSummarySchema,
  events: z.array(eventDetailSchema),
  total: z.number(),
  truncated: z.boolean(),
  locale: z.optional(z.enum(LOCALES))
}) satisfies z.ZodMiniType<ReportTrace, ReportTrace>;

function assertReportTrace(value: unknown): asserts value is ReportTrace {
  const parsed = z.safeParse(reportTraceSchema, value);
  if (!parsed.success) {
    throw new TypeError(`report-trace: ${firstIssue(parsed.error)}`);
  }
}

/** @internal */
export function parseReportTrace(text: string): ReportTrace {
  const value: unknown = JSON.parse(text);
  assertReportTrace(value);
  return value;
}

export function reportTrace(): ReportTrace | undefined {
  const text = document.getElementById(REPORT_ELEMENT_ID)?.textContent;
  return text ? parseReportTrace(text) : undefined;
}
