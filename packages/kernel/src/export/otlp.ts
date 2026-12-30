import type { EventOf, PromptSlot, Trace, TraceEvent } from "../schema/index.ts";
import { reconstruct } from "../context/reconstruct.ts";
import { pairToolResults } from "../projection/tool-results.ts";
import { laneIds, laneOf, mainAgentId, promptSnapshot } from "../trace/lanes.ts";
import { compact, fnv1a, isRecordedTs, recordedTsBounds } from "../utils.ts";

export const OTLP_SEMCONV_VERSION = "gen-ai-dev/1.42.0-dev" as const;

export type OtlpKeyValue = { key: string; value: OtlpAnyValue };
export type OtlpAnyValue =
  | { stringValue: string }
  | { intValue: string }
  | { boolValue: boolean }
  | { arrayValue: { values: OtlpAnyValue[] } }
  | { kvlistValue: { values: OtlpKeyValue[] } };
export type OtlpSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes?: OtlpKeyValue[];
  status?: { code: number; message?: string };
};
export type OtlpExportTraceRequest = {
  resourceSpans: {
    resource: { attributes: OtlpKeyValue[] };
    scopeSpans: { scope: { name: string }; spans: OtlpSpan[] }[];
  }[];
};

const LAZY_JSON_ARRAY = Symbol.for("rivus.estela.lazyJsonArray");

/** Non-plain wrapper so streaming JSON writers emit items lazily without holding all spans in memory. */
export class LazyJsonArray<T> {
  readonly [LAZY_JSON_ARRAY] = true;
  readonly items: () => Iterable<T>;
  constructor(items: () => Iterable<T>) {
    this.items = items;
  }
}

// Brand-symbol guard for LazyJsonArray instances across streaming serializers.
export const isLazyJsonArray = (v: unknown): v is LazyJsonArray<unknown> =>
  typeof v === "object" && v !== null && LAZY_JSON_ARRAY in v;

export type OtlpExportTraceStream = {
  resourceSpans: {
    resource: { attributes: OtlpKeyValue[] };
    scopeSpans: { scope: { name: string }; spans: LazyJsonArray<OtlpSpan> }[];
  }[];
};

const OUTPUT_KINDS = new Set<TraceEvent["kind"]>(["assistant", "reasoning", "tool_call"]);
const SEEDS = [0x811c9dc5, 0x01935a51, 0x1003f0e1, 0x0ffee2d3] as const;
const hex = (k: string, n: number) =>
  SEEDS.slice(0, n)
    .map((s) => fnv1a(k, s).toString(16).padStart(8, "0"))
    .join("");
const nano = (ms: number) => {
  const whole = Math.max(0, Math.round(ms));
  const sec = Math.floor(whole / 1000);
  return `${sec}${String(whole - sec * 1000).padStart(3, "0")}000000`;
};
const str = (stringValue: string): OtlpAnyValue => ({ stringValue });
const json = (v: unknown): OtlpAnyValue => ({ stringValue: JSON.stringify(v) });
const int = (v: number): OtlpAnyValue => ({ intValue: String(Math.round(v)) });
const kv = (key: string, value: OtlpAnyValue): OtlpKeyValue => ({ key, value });
const opt = <T>(k: string, v: T | undefined, w: (x: T) => OtlpAnyValue): OtlpKeyValue[] =>
  v !== undefined ? [kv(k, w(v))] : [];

type Msg = { role: string; parts: Record<string, unknown>[] };
const textPart = (type: string, v: unknown) => (typeof v === "string" ? [{ type, content: v }] : []);
const callPart = (e: EventOf<"tool_call">) => ({
  type: "tool_call",
  id: e.payload.callId,
  name: e.payload.name,
  arguments: e.payload.args ?? null
});

function genAiMessage(e: TraceEvent): Msg | undefined {
  switch (e.kind) {
    case "user":
    case "assistant":
      return { role: e.kind, parts: textPart("text", e.payload.text) };
    case "system":
      return typeof e.payload.text === "string"
        ? { role: "system", parts: textPart("text", e.payload.text) }
        : undefined;
    case "reasoning":
      return { role: "assistant", parts: textPart("reasoning", e.payload.text) };
    case "tool_call":
      return { role: "assistant", parts: [callPart(e)] };
    case "tool_result":
      return {
        role: "tool",
        parts: [{ type: "tool_call_response", id: e.payload.callId, response: e.payload.output ?? null }]
      };
    default:
      return undefined;
  }
}

function collectOutputMessages(laneEvents: readonly TraceEvent[], req: EventOf<"request">): Msg[] {
  if (req.requestId === undefined) {
    return [];
  }
  const output: Msg[] = [];
  for (const item of laneEvents) {
    if (item.id === req.id || item.requestId !== req.requestId || !OUTPUT_KINDS.has(item.kind)) {
      continue;
    }
    if (item.kind === "tool_call") {
      const last = output.at(-1);
      if (last?.role === "assistant") {
        last.parts.push(callPart(item));
      } else {
        output.push({ role: "assistant", parts: [callPart(item)] });
      }
      continue;
    }
    const msg = genAiMessage(item);
    if (msg?.parts.length) {
      output.push(msg);
    }
  }
  return output;
}

type OtlpContext = {
  trace: Trace;
  mainId: string;
  keyBase: string;
  traceId: string;
  byId: ReadonlyMap<string, TraceEvent>;
  pairs: ReturnType<typeof pairToolResults>;
  msgJson: Map<TraceEvent, string | null>;
  byEvent: Map<string, string>;
  byGroup: Map<string, string>;
  byLane: Map<string, string>;
};

const cachedMsgJson = (ctx: OtlpContext, item: TraceEvent): string | undefined => {
  let cached = ctx.msgJson.get(item);
  if (cached === undefined) {
    const msg = genAiMessage(item);
    cached = msg ? JSON.stringify(msg) : null;
    ctx.msgJson.set(item, cached);
  }
  return cached ?? undefined;
};

function makeSpan(
  ctx: OtlpContext,
  spanId: string,
  parentSpanId: string | undefined,
  name: string,
  kind: number,
  start: number,
  end: number,
  attributes: OtlpKeyValue[],
  status?: OtlpSpan["status"]
): OtlpSpan {
  const safeStart = isRecordedTs(start) ? start : isRecordedTs(end) ? end : 0;
  const safeEnd = isRecordedTs(end) ? Math.max(safeStart, end) : safeStart;
  return compact({
    traceId: ctx.traceId,
    spanId,
    parentSpanId,
    name,
    kind,
    startTimeUnixNano: nano(safeStart),
    endTimeUnixNano: nano(safeEnd),
    attributes,
    status
  });
}

function slotVal<T>(
  byId: ReadonlyMap<string, TraceEvent>,
  slot: PromptSlot | undefined,
  read: (s: NonNullable<ReturnType<typeof promptSnapshot>>) => T | undefined,
  fb: () => T | undefined
): T | undefined {
  if (!slot || slot.status === "unavailable") {
    return undefined;
  }
  if (slot.recordedBy === undefined) {
    return fb();
  }
  const ev = byId.get(slot.recordedBy);
  const snap = ev ? promptSnapshot(ev) : undefined;
  return snap ? read(snap) : undefined;
}

function requestSurfaceAttrs(
  ctx: OtlpContext,
  lane: Trace["agents"][number] | undefined,
  isMain: boolean,
  laneEvents: readonly TraceEvent[],
  firstCompactionSeq: number,
  e: EventOf<"request">,
  surface: ReturnType<typeof reconstruct>
): OtlpKeyValue[] {
  if (surface.completeness === "unavailable") {
    return [];
  }
  const inputParts: string[] = [];
  for (const id of surface.visibleIds) {
    const item = ctx.byId.get(id);
    if (!item || (e.requestId !== undefined && item.requestId === e.requestId)) {
      continue;
    }
    const part = cachedMsgJson(ctx, item);
    if (part !== undefined) {
      inputParts.push(part);
    }
  }
  const output = collectOutputMessages(laneEvents, e);
  const findSlot = (n: "system" | "tools") => surface.slots.find((s): s is PromptSlot => s.name === n);
  const sys = slotVal(
    ctx.byId,
    findSlot("system"),
    (s) => s.systemPrompt,
    () => (isMain ? ctx.trace.session.systemPrompt : lane?.systemPrompt)
  );
  const tools = slotVal(
    ctx.byId,
    findSlot("tools"),
    (s) => s.tools,
    () => (Array.isArray(ctx.trace.session.tools) ? ctx.trace.session.tools : undefined)
  );
  const compacted = firstCompactionSeq < e.seq;
  return [
    ...opt("gen_ai.input.messages", inputParts.length ? `[${inputParts.join(",")}]` : undefined, str),
    ...opt("gen_ai.output.messages", output.length ? output : undefined, json),
    ...opt("gen_ai.system_instructions", sys !== undefined ? [{ type: "text", content: sys }] : undefined, json),
    ...opt("gen_ai.tool.definitions", tools, json),
    ...(compacted ? [kv("gen_ai.conversation.compacted", { boolValue: true })] : [])
  ];
}

function buildRequestSpan(
  ctx: OtlpContext,
  laneId: string,
  lane: Trace["agents"][number] | undefined,
  isMain: boolean,
  laneEvents: readonly TraceEvent[],
  firstCompactionSeq: number,
  rootSpanId: string,
  e: EventOf<"request">
): OtlpSpan {
  const spanId = hex(`request:${ctx.keyBase}\0${e.id}`, 2);
  ctx.byEvent.set(e.id, spanId);
  if (e.requestId !== undefined && !ctx.byGroup.has(`${laneId}\0${e.requestId}`)) {
    ctx.byGroup.set(`${laneId}\0${e.requestId}`, spanId);
  }
  const { model, responseId, finishReason, usage: u, startedAt, durationMs } = e.payload;
  const [start, surface] = [startedAt ?? e.ts, reconstruct(ctx.trace, e.id)];
  const usageKvs: [string, number | undefined][] = [
    ["input_tokens", u?.inputTokens],
    ["output_tokens", u?.outputTokens],
    ["cache_read.input_tokens", u?.cacheReadTokens],
    ["cache_write.input_tokens", u?.cacheWriteTokens],
    ["reasoning.output_tokens", u?.reasoningTokens]
  ];
  const attrs: OtlpKeyValue[] = [
    kv("gen_ai.operation.name", str("chat")),
    ...opt("gen_ai.request.model", model, str),
    ...opt("gen_ai.response.id", responseId, str),
    ...opt("gen_ai.response.finish_reasons", finishReason, (f) => ({ arrayValue: { values: [str(f)] } })),
    ...usageKvs.flatMap(([k, v]) => opt(`gen_ai.usage.${k}`, v, int)),
    ...requestSurfaceAttrs(ctx, lane, isMain, laneEvents, firstCompactionSeq, e, surface)
  ];
  return makeSpan(
    ctx,
    spanId,
    rootSpanId,
    model !== undefined ? `chat ${model}` : "chat",
    3,
    start,
    durationMs !== undefined ? start + durationMs : start,
    attrs
  );
}

function buildToolSpan(ctx: OtlpContext, laneId: string, rootSpanId: string, e: EventOf<"tool_call">): OtlpSpan {
  const { callId, name, args } = e.payload;
  const parent = (e.requestId !== undefined ? ctx.byGroup.get(`${laneId}\0${e.requestId}`) : undefined) ?? rootSpanId;
  const [res, spanId] = [ctx.pairs.byCall.get(e), hex(`tool:${ctx.keyBase}\0${e.id}`, 2)];
  ctx.byEvent.set(e.id, spanId);
  const msg = typeof res?.payload.output === "string" ? res.payload.output : undefined;
  const status = res?.payload.isError === true ? compact({ code: 2, message: msg }) : undefined;
  return makeSpan(
    ctx,
    spanId,
    parent,
    `execute_tool ${name}`,
    3,
    e.ts,
    res?.ts ?? e.ts,
    [
      kv("gen_ai.operation.name", str("execute_tool")),
      kv("gen_ai.tool.name", str(name)),
      kv("gen_ai.tool.call.id", str(callId)),
      ...opt("gen_ai.tool.call.arguments", args, json),
      ...opt("gen_ai.tool.call.result", res?.payload.output, json)
    ],
    status
  );
}

function* iterLaneSpans(ctx: OtlpContext, laneId: string): Generator<OtlpSpan> {
  const laneEvents = ctx.trace.events.filter((e) => laneOf(e, ctx.mainId) === laneId);
  if (!laneEvents.length) {
    return;
  }
  const [lane, isMain] = [ctx.trace.agents.find((a) => a.id === laneId), laneId === ctx.mainId];
  const parentSpanId =
    (lane?.spawnEventId ? ctx.byEvent.get(lane.spawnEventId) : undefined) ??
    (!isMain && lane?.parentId ? ctx.byLane.get(lane.parentId) : undefined) ??
    (isMain ? undefined : ctx.byLane.get(ctx.mainId));
  const agentName = isMain ? ctx.trace.agent : (lane?.title ?? laneId);
  const rootSpanId = hex(`lane:${ctx.keyBase}\0${laneId}`, 2);
  ctx.byLane.set(laneId, rootSpanId);
  const { start: laneStart, end: laneEnd } = recordedTsBounds(laneEvents);
  const firstCompactionSeq = laneEvents.reduce(
    (min, e) => (e.kind === "compaction" && e.seq < min ? e.seq : min),
    Number.POSITIVE_INFINITY
  );
  yield makeSpan(ctx, rootSpanId, parentSpanId, `invoke_agent ${agentName}`, 1, laneStart, laneEnd, [
    kv("gen_ai.operation.name", str("invoke_agent")),
    kv("gen_ai.agent.name", str(agentName)),
    ...opt("gen_ai.agent.version", ctx.trace.agentVersion, str),
    kv("gen_ai.conversation.id", str(ctx.trace.session.id))
  ]);

  // Requests first, so a tool span can name its request's chat span as parent.
  for (const e of laneEvents) {
    if (e.kind === "request") {
      yield buildRequestSpan(ctx, laneId, lane, isMain, laneEvents, firstCompactionSeq, rootSpanId, e);
    }
  }
  for (const e of laneEvents) {
    if (e.kind === "tool_call") {
      yield buildToolSpan(ctx, laneId, rootSpanId, e);
    }
  }
}

function* iterOtlpSpans(trace: Trace): Generator<OtlpSpan> {
  const keyBase = `${trace.agent}\0${trace.session.id}`;
  const ctx: OtlpContext = {
    trace,
    mainId: mainAgentId(trace),
    keyBase,
    traceId: hex(keyBase, 4),
    byId: new Map(trace.events.map((e) => [e.id, e])),
    pairs: pairToolResults(trace),
    msgJson: new Map(),
    byEvent: new Map(),
    byGroup: new Map(),
    byLane: new Map()
  };
  for (const laneId of laneIds(trace)) {
    yield* iterLaneSpans(ctx, laneId);
  }
}

export function toOtlp(trace: Trace): OtlpExportTraceRequest {
  const resource = { attributes: [kv("service.name", str("estela"))] };
  return {
    resourceSpans: [{ resource, scopeSpans: [{ scope: { name: "estela" }, spans: [...iterOtlpSpans(trace)] }] }]
  };
}

export function toOtlpStream(trace: Trace): OtlpExportTraceStream {
  const resource = { attributes: [kv("service.name", str("estela"))] };
  return {
    resourceSpans: [
      { resource, scopeSpans: [{ scope: { name: "estela" }, spans: new LazyJsonArray(() => iterOtlpSpans(trace)) }] }
    ]
  };
}
