import type { Capability } from "@rivus/agent-kit/transcript";
import { compact, TRACE_SCHEMA, type Trace, type TraceEvent } from "@rivus/estela-kernel";
import { isPlainObject } from "es-toolkit/predicate";
import * as z from "zod/mini";
import { placeRequestsBeforeOutput } from "./request-order.ts";

export type BridgeJsonValue = null | boolean | number | bigint | string | BridgeJsonValue[] | BridgeJsonObject;
export type BridgeJsonObject = { [key: string]: BridgeJsonValue };
export interface DimBranchEvent {
  id: string;
  sequence: number | bigint;
  create_at: number | bigint;
  type: string;
  name: string;
  data: Record<string, unknown>;
}
export interface DimSessionConfig {
  readonly cwd: string;
  readonly model?: Readonly<{ providerId: string; modelId: string }>;
  readonly systemPrompt?: string;
}

const numLike = z.union([z.number(), z.bigint()]);
const nullStr = z.nullish(z.string());
const nullNum = z.nullish(numLike);
const nullTrig = z.nullish(z.enum(["auto", "manual"]));
const rawEvS = z.object({
  id: z.string(),
  sequence: numLike,
  create_at: numLike,
  type: z.string(),
  name: z.string(),
  data: z.looseObject({})
});
const textS = z.object({ type: z.literal("text"), text: z.string() });
const imgS = z.object({
  type: z.literal("image"),
  source: z.nullish(z.looseObject({ mediaType: nullStr, media_type: nullStr }))
});
const contentS = z.union([z.string(), z.array(z.unknown())]);
const toolObjS = z.object({ id: z.string(), name: z.string(), input: z.optional(z.unknown()) });
const resObjS = z.object({ content: z.optional(z.unknown()), text: nullStr, isError: z.nullish(z.boolean()) });
const S = {
  user: z.object({ user: z.object({ content: contentS }) }),
  reqId: z.object({ request_id: nullStr }),
  delta: z.object({ request_id: nullStr, delta: z.string() }),
  call: z.object({
    request_id: nullStr,
    request: z.object({ modelId: nullStr, system: nullStr, tools: z.nullish(z.array(z.unknown())) })
  }),
  usage: z.object({
    request_id: nullStr,
    usage: z.object({
      promptTokens: nullNum,
      completionTokens: nullNum,
      totalTokens: nullNum,
      cacheReadTokens: nullNum,
      cacheWriteTokens: nullNum,
      reasoningTokens: nullNum
    })
  }),
  end: z.object({ request_id: nullStr, finish_reason: nullStr }),
  tool: z.object({ request_id: nullStr, call: z.nullish(toolObjS), calls: z.nullish(z.array(toolObjS)) }),
  res: z.object({
    request_id: nullStr,
    call_id: nullStr,
    result: z.optional(z.unknown()),
    results: z.nullish(z.array(z.object({ call_id: z.string(), result: z.unknown() })))
  }),
  comp: z.object({
    status: nullStr,
    trigger: nullTrig,
    pre_tokens: nullNum,
    post_tokens: nullNum,
    retain_from: nullStr,
    diagnostics: z.nullish(
      z.looseObject({
        trigger: nullTrig,
        estimatedInputTokens: nullNum,
        estimatedOutputTokens: nullNum,
        retainFrom: nullStr
      })
    )
  })
};

type Ev = z.infer<typeof rawEvS>;
type Pending = {
  requestId: string;
  startedAt?: number;
  model?: string;
  usage?: Record<string, number>;
  finishReason?: string;
  callEv?: Ev;
  lastEv?: Ev;
  lastTs?: number;
  emitted?: boolean;
};
interface State {
  events: TraceEvent[];
  rawById: Map<string, unknown>;
  usedIds: Set<string>;
  rawIdx: Map<string, number>;
  seenCalls: Set<string>;
  seenRes: Set<string>;
  pending: Map<string, Pending>;
  lastSys?: string;
  lastTools?: string;
}

const parse = <T>(schema: z.ZodMiniType<T>, data: unknown): T | undefined => {
  const r = z.safeParse(schema, data);
  return r.success ? r.data : undefined;
};
const toNum = (v: number | bigint | null | undefined) =>
  v != null && Number.isFinite(Number(v)) ? Number(v) : undefined;
const meta = (id: string, ts: number, line: number, requestId?: string) =>
  compact({ id, seq: 0, ts, source: { file: "dimcode.sqlite", offset: 0, length: 0, line }, requestId });

// Walks JSON.parse output; `isPlainObject` rejects non-plain objects and `Object.fromEntries` keeps own `__proto__` keys.
/** @internal */
export function toParsedJson(v: unknown): BridgeJsonValue {
  if (v === null || typeof v === "string" || typeof v === "boolean" || typeof v === "number") {
    return v;
  }
  if (Array.isArray(v)) {
    return v.map(toParsedJson);
  }
  if (isPlainObject(v)) {
    return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, toParsedJson(val)]));
  }
  throw new TypeError("Expected JSON value");
}

/** @internal */
export function toJsonSafe(value: unknown): BridgeJsonValue {
  // TS lib types JSON.stringify as returning string, but undefined/function/symbol produce undefined at runtime.
  const json = JSON.stringify(value, (_k, v: unknown) =>
    typeof v === "bigint" ? (Number.isFinite(Number(v)) ? Number(v) : String(v)) : v
  ) as string | undefined;
  return json === undefined ? null : toParsedJson(JSON.parse(json));
}

/** Ensures a plain object has no undefined keys or bigint values before crossing the Dim bridge. */
export function toJsonSafeObject(value: unknown): BridgeJsonObject {
  const safe = toJsonSafe(value);
  // Known-union narrowing over BridgeJsonValue.
  return typeof safe === "object" && safe !== null && !Array.isArray(safe) ? safe : {};
}

function emit(s: State, event: TraceEvent, raw: Ev): string {
  const base = event.id || `seq-${s.events.length + 1}`;
  let id = base;
  for (let n = 2; s.usedIds.has(id); n += 1) {
    id = `${base}#${n}`;
  }
  s.usedIds.add(id);
  s.events.push({ ...event, id, seq: s.events.length + 1 });
  s.rawById.set(id, toJsonSafe(raw));
  return id;
}

const pendingOf = (s: State, id: string): Pending => s.pending.get(id) ?? s.pending.set(id, { requestId: id }).get(id)!;

function emitReq(s: State, p: Pending, ev: Ev, ts: number, done: boolean): void {
  const durationMs = done && p.startedAt !== undefined && ts >= p.startedAt ? ts - p.startedAt : undefined;
  const payload = compact({
    granularity: "request" as const,
    model: p.model,
    startedAt: p.startedAt,
    durationMs,
    usage: p.usage,
    finishReason: p.finishReason
  });
  emit(s, { ...meta(ev.id, ts, toNum(ev.sequence) ?? 0, p.requestId), kind: "request", payload }, p.callEv ?? ev);
  p.emitted = true;
}

function joinParts(parts: readonly unknown[]): { text?: string; hasImage: boolean; mediaType?: string } {
  const texts: string[] = [];
  let hasImage = false;
  let mediaType: string | undefined;
  for (const part of parts) {
    const t = parse(textS, part);
    if (t?.text) {
      texts.push(t.text);
      continue;
    }
    const img = parse(imgS, part);
    if (img) {
      hasImage = true;
      mediaType ??= img.source?.mediaType ?? img.source?.media_type ?? undefined;
    }
  }
  return { text: texts.length ? texts.join("\n") : undefined, hasImage, mediaType };
}

function resultPayload(raw: unknown): { output?: unknown; isError?: boolean } {
  const o = parse(resObjS, raw);
  const c = parse(contentS, o?.content);
  const text = typeof c === "string" ? c : c ? joinParts(c).text : undefined;
  const output = text ?? o?.text ?? (raw === undefined ? undefined : toJsonSafe(raw));
  return compact({ output, isError: o?.isError ?? undefined });
}

const onDelta = (kind: "reasoning" | "assistant") => (s: State, ev: Ev, line: number, ts: number) => {
  const d = parse(S.delta, ev.data);
  if (!d?.delta) {
    return;
  }
  const reqId = d.request_id ?? undefined;
  const prev = s.events.at(-1);
  if (prev?.kind === kind && prev.requestId === reqId) {
    prev.payload = { ...prev.payload, text: `${prev.payload.text ?? ""}${d.delta}` };
  } else {
    emit(s, { ...meta(ev.id, ts, line, reqId), kind, payload: { text: d.delta } }, ev);
  }
};

const onToolCall = (s: State, ev: Ev, line: number, ts: number) => {
  const d = parse(S.tool, ev.data);
  const reqId = d?.request_id ?? undefined;
  for (const c of d?.calls ?? (d?.call ? [d.call] : [])) {
    const key = `${reqId ?? ""}\0${c.id}`;
    if (!c.id || !c.name || s.seenCalls.has(key)) {
      continue;
    }
    s.seenCalls.add(key);
    const args = c.input === undefined ? undefined : toJsonSafe(c.input);
    const m = meta(d?.calls ? `${ev.id}:${c.id}` : ev.id, ts, line, reqId);
    emit(s, { ...m, kind: "tool_call", payload: compact({ callId: c.id, name: c.name, args }) }, ev);
  }
};

const onToolResult = (s: State, ev: Ev, line: number, ts: number) => {
  const d = parse(S.res, ev.data);
  const reqId = d?.request_id ?? undefined;
  for (const r of d?.results ?? (d?.call_id ? [{ call_id: d.call_id, result: d.result }] : [])) {
    const key = `${reqId ?? ""}\0${r.call_id}`;
    if (!r.call_id || s.seenRes.has(key)) {
      continue;
    }
    s.seenRes.add(key);
    const m = meta(d?.results ? `${ev.id}:${r.call_id}` : ev.id, ts, line, reqId);
    emit(s, { ...m, kind: "tool_result", payload: { callId: r.call_id, ...resultPayload(r.result) } }, ev);
  }
};

const onModelCall = (s: State, ev: Ev, line: number, ts: number) => {
  const d = parse(S.call, ev.data);
  if (!d) {
    return;
  }
  const reqId = d.request_id ?? undefined;
  const sys = d.request.system ?? undefined;
  const tools = d.request.tools?.map(toJsonSafe);
  const toolsKey = tools === undefined ? undefined : JSON.stringify(tools);
  const sysCh = sys !== undefined && sys !== s.lastSys;
  const toolsCh = toolsKey !== undefined && toolsKey !== s.lastTools;
  if (sysCh || toolsCh) {
    s.lastSys = sysCh ? sys : s.lastSys;
    s.lastTools = toolsCh ? toolsKey : s.lastTools;
    const payload = compact({
      type: "prompt_snapshot",
      systemPrompt: sysCh ? sys : undefined,
      tools: toolsCh ? tools : undefined
    });
    emit(s, { ...meta(`${ev.id}:prompt`, ts, line, reqId), kind: "system", payload }, ev);
  }
  if (reqId) {
    Object.assign(pendingOf(s, reqId), {
      model: d.request.modelId ?? s.pending.get(reqId)?.model,
      callEv: ev,
      lastEv: ev,
      lastTs: ts
    });
  }
};

const onCompaction = (s: State, ev: Ev, line: number, ts: number) => {
  const d = parse(S.comp, ev.data);
  if (!d || (d.status != null && d.status !== "completed")) {
    return;
  }
  const diag = d.diagnostics;
  const payload = compact({
    trigger: d.trigger ?? diag?.trigger ?? undefined,
    preTokens: toNum(d.pre_tokens ?? diag?.estimatedInputTokens),
    postTokens: toNum(d.post_tokens ?? diag?.estimatedOutputTokens)
  });
  const priorCount = s.events.length;
  const compId = emit(s, { ...meta(ev.id, ts, line), kind: "compaction", payload }, ev);
  const retain = d.retain_from ?? diag?.retainFrom;
  const idx = retain ? (s.rawIdx.get(retain) ?? s.events.findIndex((e, i) => i < priorCount && e.id === retain)) : -1;
  for (const prior of s.events.slice(0, idx >= 0 && idx <= priorCount ? idx : priorCount)) {
    if (prior.kind !== "compaction") {
      prior.shadowedBy ??= compId;
    }
  }
};

const HANDLERS: Record<string, (s: State, ev: Ev, line: number, ts: number) => void> = {
  "input/message": (s, ev, line, ts) => {
    const p = parse(S.user, ev.data);
    if (!p) {
      return;
    }
    const c = p.user.content;
    const j = typeof c === "string" ? { text: c || undefined, hasImage: false } : joinParts(c);
    const payload =
      j.text !== undefined
        ? { text: j.text }
        : j.hasImage
          ? compact({ image: true, mediaType: j.mediaType })
          : undefined;
    if (payload) {
      emit(s, { ...meta(ev.id, ts, line), kind: "user", payload }, ev);
    }
  },
  "step/model-start": (s, ev, _l, ts) => {
    const reqId = parse(S.reqId, ev.data)?.request_id;
    if (reqId) {
      Object.assign(pendingOf(s, reqId), { startedAt: ts, lastEv: ev, lastTs: ts });
    }
  },
  "model/call": onModelCall,
  "model/usage": (s, ev, _l, ts) => {
    const d = parse(S.usage, ev.data);
    if (!d?.request_id) {
      return;
    }
    const u = d.usage;
    const usage = compact({
      inputTokens: toNum(u.promptTokens),
      outputTokens: toNum(u.completionTokens),
      totalTokens: toNum(u.totalTokens),
      cacheReadTokens: toNum(u.cacheReadTokens),
      cacheWriteTokens: toNum(u.cacheWriteTokens),
      reasoningTokens: toNum(u.reasoningTokens)
    });
    if (Object.keys(usage).length) {
      Object.assign(pendingOf(s, d.request_id), { usage, lastEv: ev, lastTs: ts });
    }
  },
  "step/model-output-end": (s, ev, _l, ts) => {
    const d = parse(S.end, ev.data);
    if (!d?.request_id) {
      return;
    }
    const p = pendingOf(s, d.request_id);
    p.finishReason = d.finish_reason ?? p.finishReason;
    if (!p.emitted) {
      emitReq(s, p, ev, ts, true);
    }
  },
  "step/thinking": onDelta("reasoning"),
  "step/text": onDelta("assistant"),
  "step/tool-use": onToolCall,
  "step/tool-call": onToolCall,
  "step/tool-result": onToolResult,
  "step/tool-completed": onToolResult,
  "context/compaction": onCompaction
};

/** Translates Dim timeline events into a canonical Estela Trace plus sanitized originals by event id. */
export function translateDimTimeline(
  rawEvents: readonly DimBranchEvent[],
  options: { readonly sessionId: string; readonly sessionConfig?: DimSessionConfig | null }
): { readonly trace: Trace; readonly rawById: ReadonlyMap<string, unknown> } {
  const s: State = {
    events: [],
    rawById: new Map(),
    usedIds: new Set(),
    rawIdx: new Map(),
    seenCalls: new Set(),
    seenRes: new Set(),
    pending: new Map()
  };
  let [startedAt, endedAt]: [number | undefined, number | undefined] = [undefined, undefined];
  for (const item of rawEvents) {
    const p = parse(rawEvS, item);
    if (!p) {
      continue;
    }
    const [line, ts] = [toNum(p.sequence) ?? 0, toNum(p.create_at) ?? 0];
    if (ts > 0) {
      startedAt ??= ts;
      endedAt = ts;
    }
    s.rawIdx.set(p.id, s.events.length);
    HANDLERS[`${p.type}/${p.name}`]?.(s, p, line, ts);
  }
  for (const p of s.pending.values()) {
    if (!p.emitted && p.lastEv && (p.model !== undefined || p.usage !== undefined)) {
      emitReq(s, p, p.lastEv, p.lastTs ?? 0, false);
    }
  }
  placeRequestsBeforeOutput(s.events);
  const has = (fn: (e: TraceEvent) => boolean) => s.events.some(fn);
  const compTok = (e: TraceEvent) => e.kind === "compaction" && (e.payload.preTokens ?? e.payload.postTokens) != null;
  const capabilities: Capability[] = (
    [
      [has((e) => e.kind === "request"), "requests"],
      [has((e) => e.kind === "request" && e.payload.usage !== undefined), "usage"],
      [has((e) => e.kind === "request" && e.payload.durationMs !== undefined), "durations"],
      [has((e) => e.kind === "reasoning"), "reasoning"],
      [has((e) => e.kind === "compaction"), "compaction"],
      [has(compTok), "compactionTokens"],
      [has((e) => e.kind === "system" && Boolean(e.payload.systemPrompt?.length)), "systemPrompt"],
      [has((e) => e.kind === "system" && e.payload.tools !== undefined), "toolSchemas"]
    ] as const
  ).flatMap(([on, cap]) => (on ? [cap] : []));
  return {
    trace: {
      schema: TRACE_SCHEMA,
      agent: "dim",
      session: compact({ id: options.sessionId, cwd: options.sessionConfig?.cwd, startedAt, endedAt }),
      capabilities,
      agents: [{ id: "dim" }],
      events: s.events,
      skipped: []
    },
    rawById: s.rawById
  };
}
