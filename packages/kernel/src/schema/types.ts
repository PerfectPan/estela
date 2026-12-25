import type {
  Capability,
  Lane,
  PromptSnapshotPayload,
  SourcePointer,
  TranscriptEventKind,
  TranscriptEventOf,
  TranscriptEventPayloads,
  TranscriptSession
} from "@rivus/agent-kit/transcript";
import * as z from "zod/mini";

export const TRACE_SCHEMA = "estela" as const;

const [opt, str, num, bool, obj, loose, arr] = [
  z.optional,
  z.string(),
  z.number(),
  z.boolean(),
  z.object,
  z.looseObject,
  z.array
];
const [optStr, optNum, optBool] = [opt(str), opt(num), opt(bool)];

const capabilitySchema = z.enum([
  "requests",
  "usage",
  "durations",
  "reasoning",
  "compaction",
  "compactionTokens",
  "subagents",
  "systemPrompt",
  "toolSchemas",
  "hooks"
] as const) satisfies z.ZodMiniType<Capability, Capability>;

const sourcePointerSchema = obj({
  file: str,
  offset: num,
  length: num,
  line: num,
  codec: opt(z.literal("zstd")),
  sqlite: opt(obj({ table: str, column: str, rowid: num }))
}) satisfies z.ZodMiniType<SourcePointer, SourcePointer>;

const truncatedPathSchema = arr(z.union([str, num]));
export type TruncatedPath = z.infer<typeof truncatedPathSchema>;

type PayloadViewFields = { $truncated?: TruncatedPath[] };
type SystemViewFields = PayloadViewFields & { systemPromptSameAs?: string; toolsSameAs?: string };

export type TraceEventPayloads = {
  [K in TranscriptEventKind]: TranscriptEventPayloads[K] & (K extends "system" ? SystemViewFields : PayloadViewFields);
};
export type EventOf<K extends TranscriptEventKind> = {
  [Kind in K]: Omit<TranscriptEventOf<Kind>, "payload"> & { payload: TraceEventPayloads[Kind] };
}[K];
export type TraceEvent = EventOf<TranscriptEventKind>;
export type TracePromptSnapshotPayload = PromptSnapshotPayload & SystemViewFields;

const vf = { $truncated: opt(arr(truncatedPathSchema)) };
const usageSchema = obj({
  inputTokens: optNum,
  outputTokens: optNum,
  totalTokens: optNum,
  cacheReadTokens: optNum,
  cacheWriteTokens: optNum,
  cacheWrite1hTokens: optNum,
  reasoningTokens: optNum
});
const msgSchema = loose({
  text: optStr,
  image: optBool,
  mediaType: optStr,
  meta: optBool,
  compactSummary: optBool,
  command: optBool,
  injected: optBool,
  continued: optBool,
  ...vf
});

/** @internal */
export const payloadSchemas = {
  user: msgSchema,
  assistant: msgSchema,
  reasoning: loose({ text: optStr, redacted: optBool, ...vf }),
  tool_call: loose({ callId: str, name: str, title: optStr, args: opt(z.unknown()), ...vf }),
  tool_result: loose({
    callId: str,
    output: opt(z.unknown()),
    isError: optBool,
    exitCode: optNum,
    orphan: optBool,
    ...vf
  }),
  request: loose({
    model: optStr,
    responseId: optStr,
    usage: opt(usageSchema),
    startedAt: optNum,
    durationMs: optNum,
    finishReason: optStr,
    granularity: opt(z.enum(["request", "turn", "session"])),
    modelCalls: optNum,
    usageByModel: opt(z.record(str, obj({ usage: usageSchema, modelCalls: optNum }))),
    pricingMultiplier: optNum,
    ...vf
  }),
  system: loose({
    type: optStr,
    text: optStr,
    durationMs: optNum,
    systemPrompt: optStr,
    tools: opt(arr(z.unknown())),
    systemPromptSameAs: optStr,
    toolsSameAs: optStr,
    ...vf
  }),
  compaction: loose({
    trigger: opt(z.enum(["auto", "manual"])),
    preTokens: optNum,
    postTokens: optNum,
    summaryEventId: optStr,
    ...vf
  }),
  hook: loose({ type: str, name: optStr, event: optStr, exitCode: optNum, ...vf }),
  unknown: loose({ type: str, ...vf })
} satisfies { [K in TranscriptEventKind]: z.ZodMiniType<TraceEventPayloads[K], TraceEventPayloads[K]> };

const bodyFields = {
  id: str,
  seq: num,
  ts: num,
  agentId: optStr,
  parentId: optStr,
  requestId: optStr,
  shadowedBy: optStr,
  source: sourcePointerSchema
};

const eventUnion = <E extends z.core.$ZodShape>(extra: E) => {
  const of = <K extends TranscriptEventKind>(kind: K) =>
    obj({ ...bodyFields, ...extra, kind: z.literal(kind), payload: payloadSchemas[kind] });
  return z.discriminatedUnion("kind", [
    of("user"),
    of("assistant"),
    of("reasoning"),
    of("tool_call"),
    of("tool_result"),
    of("request"),
    of("system"),
    of("compaction"),
    of("hook"),
    of("unknown")
  ]);
};

export const traceEventSchema = eventUnion({ original: opt(z.unknown()) }) satisfies z.ZodMiniType<
  TraceEvent,
  TraceEvent
>;
export const traceEventBodySchema = eventUnion({});

export const laneSchema = obj({
  id: str,
  parentId: optStr,
  spawnEventId: optStr,
  title: optStr,
  systemPrompt: optStr,
  unavailable: optBool
}) satisfies z.ZodMiniType<Lane, Lane>;

export type TraceSession = TranscriptSession & { $truncated?: TruncatedPath[] };
export const traceSessionSchema = obj({
  id: str,
  title: optStr,
  cwd: optStr,
  startedAt: optNum,
  endedAt: optNum,
  systemPrompt: optStr,
  tools: opt(z.unknown()),
  ...vf
}) satisfies z.ZodMiniType<TraceSession, TraceSession>;

export const skippedEntrySchema = obj({ line: num, file: str, reason: str, count: optNum });
export type SkippedEntry = z.infer<typeof skippedEntrySchema>;

export const viewInfoSchema = z.discriminatedUnion("fitted", [
  obj({ fitted: z.literal(false), maxString: num }),
  obj({ fitted: z.literal(true), maxString: num, budgetBytes: num, withinBudget: bool })
]);
export type ViewInfo = z.infer<typeof viewInfoSchema>;

export type Trace = {
  schema: typeof TRACE_SCHEMA;
  agent: string;
  agentVersion?: string;
  session: TraceSession;
  capabilities: Capability[];
  agents: Lane[];
  events: TraceEvent[];
  skipped: SkippedEntry[];
  sourceFiles?: string[];
  view?: ViewInfo;
};

export const traceSchema = obj({
  schema: z.literal(TRACE_SCHEMA),
  agent: str,
  agentVersion: optStr,
  session: traceSessionSchema,
  capabilities: arr(capabilitySchema),
  agents: arr(laneSchema),
  events: arr(traceEventSchema),
  skipped: arr(skippedEntrySchema),
  sourceFiles: opt(arr(str)),
  view: opt(viewInfoSchema)
}) satisfies z.ZodMiniType<Trace, Trace>;

export type ContextSlotName = "system" | "tools" | "summary" | "messages" | "currentTurn";
export type PromptSlot =
  | { name: "system" | "tools"; status: "unavailable" }
  | { name: "system" | "tools"; status: "present" | "empty"; recordedBy?: string };
export type EventSlot =
  | { name: "summary" | "messages" | "currentTurn"; status: "unavailable" | "empty" }
  | { name: "summary" | "messages" | "currentTurn"; status: "present"; eventIds: string[] };
export type ContextSlot = PromptSlot | EventSlot;
export type ContextTokens = {
  slots: ContextSlotName[];
  tokens: number;
  from: "request.inputTokens" | "compaction.postTokens";
};
export type ReconstructResult =
  | { eventId: string; completeness: "unavailable"; unavailable: ["event"] }
  | {
      eventId: string;
      completeness: "full" | "partial";
      visibleIds: string[];
      unavailable: ContextSlotName[];
      slots: ContextSlot[];
      tokens: ContextTokens[];
      removedIds: string[];
    };
