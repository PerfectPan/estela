import * as z from "zod/mini";
import type { EventDetailPayload, TraceViewPayload } from "./view-codec.ts";

export const DSH_VERSION = "0.2.2-rc.5";
export const CHANNEL = "/estela";

export const CHANNEL_ERROR_CODES = [
  "estela/unknown-session",
  "estela/no-log",
  "estela/unknown-trace",
  "estela/stale",
  "estela/failed",
  "estela/bad-request",
  "estela/forbidden",
  "estela/closed"
] as const;

export type ChannelErrorCode = (typeof CHANNEL_ERROR_CODES)[number];

const boundedId = z.string().check(
  z.minLength(1),
  z.maxLength(256),
  z.refine((v) => !/\p{Cc}/u.test(v), { error: "must not contain control characters" })
);

export const reportExportPayloadSchema = z.object({
  filename: z.string().check(z.minLength(1)),
  html: z.string().check(z.minLength(1)),
  truncated: z.boolean(),
  events: z.int(),
  total: z.int()
});

export type ReportExportPayload = z.output<typeof reportExportPayloadSchema>;

export const channelInputs = {
  "session/open": z.object({ sessionId: boundedId }),
  "trace/view": z.object({ traceId: boundedId, sinceTraceId: z.optional(boundedId) }),
  "trace/event": z.object({ traceId: boundedId, id: boundedId }),
  "trace/report": z.object({ traceId: boundedId, locale: z.optional(z.enum(["en", "zh-CN"])) })
} as const;

export type ChannelInputs = typeof channelInputs;
export type ChannelEndpoint = keyof ChannelInputs;

export interface ChannelResults {
  "session/open": { traceId: string };
  "trace/view": TraceViewPayload;
  "trace/event": EventDetailPayload;
  "trace/report": ReportExportPayload;
}

export type ChannelInput<E extends ChannelEndpoint> = z.output<ChannelInputs[E]>;
export type ChannelResult<E extends ChannelEndpoint> = ChannelResults[E];
