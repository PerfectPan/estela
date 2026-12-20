import type { EventOf, PromptSlot, Trace, TraceEvent } from '../schema/index.ts'
import { reconstruct } from '../context/reconstruct.ts'
import { pairToolResults } from '../projection/tool-results.ts'
import { laneIds, laneOf, mainAgentId, promptSnapshot } from '../trace/lanes.ts'
import { compact, fnv1a } from '../utils.ts'

export const OTLP_SEMCONV_VERSION = 'gen-ai-dev/1.42.0-dev' as const

export type OtlpKeyValue = { key: string; value: OtlpAnyValue }
export type OtlpAnyValue =
  | { stringValue: string }
  | { intValue: string }
  | { boolValue: boolean }
  | { arrayValue: { values: OtlpAnyValue[] } }
  | { kvlistValue: { values: OtlpKeyValue[] } }
export type OtlpSpan = {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: number
  startTimeUnixNano: string
  endTimeUnixNano: string
  attributes?: OtlpKeyValue[]
  status?: { code: number; message?: string }
}
export type OtlpExportTraceRequest = {
  resourceSpans: {
    resource: { attributes: OtlpKeyValue[] }
    scopeSpans: { scope: { name: string }; spans: OtlpSpan[] }[]
  }[]
}

const OUTPUT_KINDS = new Set<TraceEvent['kind']>(['assistant', 'reasoning', 'tool_call'])
const SEEDS = [0x811c9dc5, 0x01935a51, 0x1003f0e1, 0x0ffee2d3] as const
const hex = (k: string, n: number) =>
  SEEDS.slice(0, n)
    .map(s => fnv1a(k, s).toString(16).padStart(8, '0'))
    .join('')
const nano = (ms: number) => {
  const whole = Math.max(0, Math.round(ms))
  const sec = Math.floor(whole / 1000)
  return `${sec}${String(whole - sec * 1000).padStart(3, '0')}000000`
}
const str = (stringValue: string): OtlpAnyValue => ({ stringValue })
const json = (v: unknown): OtlpAnyValue => ({ stringValue: JSON.stringify(v) })
const int = (v: number): OtlpAnyValue => ({ intValue: String(Math.round(v)) })
const kv = (key: string, value: OtlpAnyValue): OtlpKeyValue => ({ key, value })
const opt = <T>(k: string, v: T | undefined, w: (x: T) => OtlpAnyValue): OtlpKeyValue[] =>
  v !== undefined ? [kv(k, w(v))] : []

type Msg = { role: string; parts: Record<string, unknown>[] }
const textPart = (type: string, v: unknown) => (typeof v === 'string' ? [{ type, content: v }] : [])
const callPart = (e: EventOf<'tool_call'>) => ({
  type: 'tool_call',
  id: e.payload.callId,
  name: e.payload.name,
  arguments: e.payload.args ?? null,
})

function genAiMessage(e: TraceEvent): Msg | undefined {
  switch (e.kind) {
    case 'user':
    case 'assistant':
      return { role: e.kind, parts: textPart('text', e.payload.text) }
    case 'system':
      return typeof e.payload.text === 'string'
        ? { role: 'system', parts: textPart('text', e.payload.text) }
        : undefined
    case 'reasoning':
      return { role: 'assistant', parts: textPart('reasoning', e.payload.text) }
    case 'tool_call':
      return { role: 'assistant', parts: [callPart(e)] }
    case 'tool_result':
      return {
        role: 'tool',
        parts: [{ type: 'tool_call_response', id: e.payload.callId, response: e.payload.output ?? null }],
      }
    default:
      return undefined
  }
}

function collectOutputMessages(laneEvents: readonly TraceEvent[], req: EventOf<'request'>): Msg[] {
  if (req.requestId === undefined) {
    return []
  }
  const output: Msg[] = []
  for (const item of laneEvents) {
    if (item.id === req.id || item.requestId !== req.requestId || !OUTPUT_KINDS.has(item.kind)) {
      continue
    }
    if (item.kind === 'tool_call') {
      const last = output.at(-1)
      if (last?.role === 'assistant') {
        last.parts.push(callPart(item))
      } else {
        output.push({ role: 'assistant', parts: [callPart(item)] })
      }
      continue
    }
    const msg = genAiMessage(item)
    if (msg?.parts.length) {
      output.push(msg)
    }
  }
  return output
}

export function toOtlp(trace: Trace): OtlpExportTraceRequest {
  const [mainId, keyBase] = [mainAgentId(trace), `${trace.agent}\0${trace.session.id}`]
  const [traceId, byId, pairs] = [hex(keyBase, 4), new Map(trace.events.map(e => [e.id, e])), pairToolResults(trace)]
  const spans: OtlpSpan[] = []
  const [byEvent, byGroup, byLane] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()]

  const add = (
    spanId: string,
    parentSpanId: string | undefined,
    name: string,
    kind: number,
    start: number,
    end: number,
    attributes: OtlpKeyValue[],
    status?: OtlpSpan['status'],
  ) =>
    spans.push(
      compact({
        traceId,
        spanId,
        parentSpanId,
        name,
        kind,
        startTimeUnixNano: nano(start),
        endTimeUnixNano: nano(end),
        attributes,
        status,
      }),
    )

  const slotVal = <T>(
    slot: PromptSlot | undefined,
    read: (s: NonNullable<ReturnType<typeof promptSnapshot>>) => T | undefined,
    fb: () => T | undefined,
  ): T | undefined => {
    if (!slot || slot.status === 'unavailable') {
      return undefined
    }
    if (slot.recordedBy === undefined) {
      return fb()
    }
    const ev = byId.get(slot.recordedBy)
    const snap = ev ? promptSnapshot(ev) : undefined
    return snap ? read(snap) : undefined
  }

  for (const laneId of laneIds(trace)) {
    const laneEvents = trace.events.filter(e => laneOf(e, mainId) === laneId)
    if (!laneEvents.length) {
      continue
    }
    const [lane, isMain] = [trace.agents.find(a => a.id === laneId), laneId === mainId]
    const parentSpanId =
      (lane?.spawnEventId ? byEvent.get(lane.spawnEventId) : undefined)
      ?? (!isMain && lane?.parentId ? byLane.get(lane.parentId) : undefined)
      ?? (isMain ? undefined : byLane.get(mainId))
    const agentName = isMain ? trace.agent : (lane?.title ?? laneId)
    const rootSpanId = hex(`lane:${keyBase}\0${laneId}`, 2)
    byLane.set(laneId, rootSpanId)
    add(rootSpanId, parentSpanId, `invoke_agent ${agentName}`, 1, laneEvents[0]!.ts, laneEvents.at(-1)!.ts, [
      kv('gen_ai.operation.name', str('invoke_agent')),
      kv('gen_ai.agent.name', str(agentName)),
      ...opt('gen_ai.agent.version', trace.agentVersion, str),
      kv('gen_ai.conversation.id', str(trace.session.id)),
    ])

    // Requests first, so a tool span can name its request's chat span as parent.
    for (const e of laneEvents) {
      if (e.kind !== 'request') {
        continue
      }
      const spanId = hex(`request:${keyBase}\0${e.id}`, 2)
      byEvent.set(e.id, spanId)
      if (e.requestId !== undefined && !byGroup.has(`${laneId}\0${e.requestId}`)) {
        byGroup.set(`${laneId}\0${e.requestId}`, spanId)
      }
      const { model, responseId, finishReason, usage: u, startedAt, durationMs } = e.payload
      const [start, surface] = [startedAt ?? e.ts, reconstruct(trace, e.id)]
      const usageKvs: [string, number | undefined][] = [
        ['input_tokens', u?.inputTokens],
        ['output_tokens', u?.outputTokens],
        ['cache_read.input_tokens', u?.cacheReadTokens],
        ['cache_write.input_tokens', u?.cacheWriteTokens],
        ['reasoning.output_tokens', u?.reasoningTokens],
      ]
      const attrs: OtlpKeyValue[] = [
        kv('gen_ai.operation.name', str('chat')),
        ...opt('gen_ai.request.model', model, str),
        ...opt('gen_ai.response.id', responseId, str),
        ...opt('gen_ai.response.finish_reasons', finishReason, f => ({ arrayValue: { values: [str(f)] } })),
        ...usageKvs.flatMap(([k, v]) => opt(`gen_ai.usage.${k}`, v, int)),
      ]
      if (surface.completeness !== 'unavailable') {
        const input = surface.visibleIds.flatMap(id => {
          const item = byId.get(id)
          const msg =
            item && (e.requestId === undefined || item.requestId !== e.requestId) ? genAiMessage(item) : undefined
          return msg ? [msg] : []
        })
        const output = collectOutputMessages(laneEvents, e)
        const findSlot = (n: 'system' | 'tools') => surface.slots.find((s): s is PromptSlot => s.name === n)
        const sys = slotVal(
          findSlot('system'),
          s => s.systemPrompt,
          () => (isMain ? trace.session.systemPrompt : lane?.systemPrompt),
        )
        const tools = slotVal(
          findSlot('tools'),
          s => s.tools,
          () => (Array.isArray(trace.session.tools) ? trace.session.tools : undefined),
        )
        const compacted = laneEvents.some(i => i.kind === 'compaction' && i.seq < e.seq)
        attrs.push(
          ...opt('gen_ai.input.messages', input.length ? input : undefined, json),
          ...opt('gen_ai.output.messages', output.length ? output : undefined, json),
          ...opt('gen_ai.system_instructions', sys !== undefined ? [{ type: 'text', content: sys }] : undefined, json),
          ...opt('gen_ai.tool.definitions', tools, json),
          ...(compacted ? [kv('gen_ai.conversation.compacted', { boolValue: true })] : []),
        )
      }
      add(
        spanId,
        rootSpanId,
        model !== undefined ? `chat ${model}` : 'chat',
        3,
        start,
        durationMs !== undefined ? start + durationMs : start,
        attrs,
      )
    }

    for (const e of laneEvents) {
      if (e.kind !== 'tool_call') {
        continue
      }
      const { callId, name, args } = e.payload
      const parent = (e.requestId !== undefined ? byGroup.get(`${laneId}\0${e.requestId}`) : undefined) ?? rootSpanId
      const [res, spanId] = [pairs.byCall.get(e), hex(`tool:${keyBase}\0${e.id}`, 2)]
      byEvent.set(e.id, spanId)
      const msg = typeof res?.payload.output === 'string' ? res.payload.output : undefined
      const status = res?.payload.isError === true ? compact({ code: 2, message: msg }) : undefined
      add(
        spanId,
        parent,
        `execute_tool ${name}`,
        3,
        e.ts,
        res?.ts ?? e.ts,
        [
          kv('gen_ai.operation.name', str('execute_tool')),
          kv('gen_ai.tool.name', str(name)),
          kv('gen_ai.tool.call.id', str(callId)),
          ...opt('gen_ai.tool.call.arguments', args, json),
          ...opt('gen_ai.tool.call.result', res?.payload.output, json),
        ],
        status,
      )
    }
  }
  const resource = { attributes: [kv('service.name', str('estela'))] }
  return { resourceSpans: [{ resource, scopeSpans: [{ scope: { name: 'estela' }, spans }] }] }
}
