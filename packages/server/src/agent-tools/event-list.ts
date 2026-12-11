import type { TranscriptEventKind } from '@rivus/agent-kit/transcript'
import type { Trace, TraceEvent } from '@rivus/estela-schema'
import { mainAgentId, projectRequests, projectTurns, type RequestEntry } from '@rivus/estela-kernel'
import type { TraceIds } from '@rivus/estela-core'
import {
  FIELD_CHARS,
  iso,
  jsonChars,
  pageWithin,
  PROMPT_CHARS,
  put,
  putShown,
  type CutPath,
  type Redaction,
} from './bounds.ts'
import { requestEventPositions, resolveLane, turnIndexByPosition, type ListPage } from './trace-reads.ts'

interface EventListBase {
  id: string
  seq: number
  ts: string
  lane: string
  turn?: number
  requestId?: string
  shadowedBy?: string
  truncated?: CutPath[]
}

type EventListDetail =
  | { kind: 'user' | 'assistant'; text?: string }
  | { kind: 'reasoning'; text?: string; redacted?: true }
  | { kind: 'tool_call'; name?: string; callId?: string }
  | { kind: 'tool_result'; name?: string; callId?: string; isError?: true; exitCode?: number }
  | {
      kind: 'request'
      model?: string
      finishReason?: string
      inputTokens?: number
      outputTokens?: number
      durationMs?: number
    }
  | { kind: 'compaction'; trigger?: 'auto' | 'manual'; preTokens?: number; postTokens?: number }
  | { kind: 'system'; subtype?: string; text?: string }
  | { kind: 'hook'; subtype?: string; name?: string; exitCode?: number }
  | { kind: 'unknown'; subtype?: string }

type EventListItem = EventListBase & EventListDetail

interface EventListQuery {
  turn?: number
  request?: string
  lane?: string
  kind?: TranscriptEventKind
  offset?: number
  limit?: number
}

function renderEvent(
  event: TraceEvent,
  pos: number,
  mainLane: string,
  turnOf: readonly number[],
  requestByPos: ReadonlyMap<number, RequestEntry>,
  toolNames: ReadonlyMap<string, string>,
  ids: TraceIds,
  redaction: Redaction,
): EventListItem {
  const truncated: CutPath[] = []
  const clip = <K extends string>(
    target: Partial<Record<K, string>>,
    key: K,
    value: string | undefined,
    max = FIELD_CHARS,
  ): void => {
    putShown(target, key, value, max, [key], truncated, redaction)
  }

  const base: EventListBase = {
    id: ids.event(event.id),
    seq: event.seq,
    ts: iso(event.ts),
    lane: ids.lane(event.agentId ?? mainLane),
  }
  put(base, 'turn', turnOf[pos])
  clip(base, 'requestId', event.requestId)
  if (event.shadowedBy !== undefined) {
    clip(base, 'shadowedBy', ids.reference(event.shadowedBy))
  }

  const finish = (detail: EventListDetail): EventListItem => {
    if (truncated.length > 0) {
      base.truncated = truncated
    }
    return { ...base, ...detail }
  }

  switch (event.kind) {
    case 'user':
    case 'assistant': {
      const detail: Extract<EventListDetail, { kind: 'user' | 'assistant' }> = { kind: event.kind }
      clip(detail, 'text', event.payload.text, PROMPT_CHARS)
      return finish(detail)
    }
    case 'reasoning': {
      const detail: Extract<EventListDetail, { kind: 'reasoning' }> = { kind: 'reasoning' }
      clip(detail, 'text', event.payload.text, PROMPT_CHARS)
      if (event.payload.redacted === true) {
        detail.redacted = true
      }
      return finish(detail)
    }
    case 'tool_call': {
      const detail: Extract<EventListDetail, { kind: 'tool_call' }> = { kind: 'tool_call' }
      clip(detail, 'name', event.payload.name)
      clip(detail, 'callId', event.payload.callId)
      return finish(detail)
    }
    case 'tool_result': {
      const detail: Extract<EventListDetail, { kind: 'tool_result' }> = { kind: 'tool_result' }
      clip(detail, 'callId', event.payload.callId)
      clip(detail, 'name', toolNames.get(event.payload.callId))
      if (event.payload.isError === true) {
        detail.isError = true
      }
      put(detail, 'exitCode', event.payload.exitCode)
      return finish(detail)
    }
    case 'request': {
      const entry = requestByPos.get(pos)
      const detail: Extract<EventListDetail, { kind: 'request' }> = { kind: 'request' }
      clip(detail, 'model', entry?.model ?? event.payload.model)
      clip(detail, 'finishReason', event.payload.finishReason)
      put(detail, 'inputTokens', entry?.inputTokens)
      put(detail, 'outputTokens', entry?.outputTokens)
      put(detail, 'durationMs', entry?.durationMs ?? event.payload.durationMs)
      return finish(detail)
    }
    case 'compaction': {
      const detail: Extract<EventListDetail, { kind: 'compaction' }> = { kind: 'compaction' }
      put(detail, 'trigger', event.payload.trigger)
      put(detail, 'preTokens', event.payload.preTokens)
      put(detail, 'postTokens', event.payload.postTokens)
      return finish(detail)
    }
    case 'system': {
      const detail: Extract<EventListDetail, { kind: 'system' }> = { kind: 'system' }
      clip(detail, 'subtype', event.payload.type)
      clip(detail, 'text', event.payload.text, PROMPT_CHARS)
      return finish(detail)
    }
    case 'hook': {
      const detail: Extract<EventListDetail, { kind: 'hook' }> = { kind: 'hook' }
      clip(detail, 'subtype', event.payload.type)
      clip(detail, 'name', event.payload.name)
      put(detail, 'exitCode', event.payload.exitCode)
      return finish(detail)
    }
    case 'unknown': {
      const detail: Extract<EventListDetail, { kind: 'unknown' }> = { kind: 'unknown' }
      clip(detail, 'subtype', event.payload.type)
      return finish(detail)
    }
  }
}

/** Events of one session in trace order, optionally filtered by turn, request, lane, and kind, one page. */
export function listEvents(
  trace: Trace,
  traceId: string,
  ids: TraceIds,
  query: EventListQuery,
  redaction: Redaction,
): ListPage & { events: EventListItem[] } {
  const lane = resolveLane(ids, query.lane, traceId)
  const requests = projectRequests(trace)
  const positions = requestEventPositions(trace)
  const requestByPos = new Map<number, RequestEntry>()
  for (let index = 0; index < requests.length; index += 1) {
    requestByPos.set(positions[index]!, requests[index]!)
  }

  let requestFilter: { pos: number; requestId?: string } | undefined
  if (query.request !== undefined) {
    const recorded = ids.findEvent(query.request)
    if (recorded === undefined) {
      throw new TypeError(`no event ${query.request} in ${traceId}`)
    }
    // Last event with `recorded` wins, matching `TraceIds.findEvent` and `estela_get_event`.
    let targetPos = -1
    for (let index = trace.events.length - 1; index >= 0; index -= 1) {
      if (trace.events[index]!.id === recorded) {
        targetPos = index
        break
      }
    }
    const targetEvent = trace.events[targetPos]
    if (targetEvent?.kind !== 'request') {
      throw new TypeError(
        `event ${query.request} is not a request in ${traceId}; estela_list_requests lists the requests`,
      )
    }
    requestFilter = { pos: targetPos, requestId: targetEvent.requestId }
  }

  const mainLane = mainAgentId(trace)
  const turnOf = turnIndexByPosition(projectTurns(trace))
  const toolNames = new Map<string, string>()
  for (const event of trace.events) {
    if (event.kind === 'tool_call') {
      toolNames.set(event.payload.callId, event.payload.name)
    }
  }

  const matchesRequest = (event: TraceEvent, pos: number): boolean => {
    if (requestFilter === undefined) {
      return true
    }
    if (pos === requestFilter.pos) {
      return true
    }
    return Boolean(requestFilter.requestId) && event.kind !== 'request' && event.requestId === requestFilter.requestId
  }

  const matching: { event: TraceEvent; pos: number }[] = []
  for (let pos = 0; pos < trace.events.length; pos += 1) {
    const event = trace.events[pos]!
    if (
      (lane === undefined || (event.agentId ?? mainLane) === lane)
      && (query.turn === undefined || turnOf[pos] === query.turn)
      && matchesRequest(event, pos)
      && (query.kind === undefined || event.kind === query.kind)
    ) {
      matching.push({ event, pos })
    }
  }

  const offset = query.offset ?? 0
  const base = { traceId, total: matching.length, offset }
  const page = pageWithin(
    matching,
    { offset, limit: query.limit ?? 50 },
    ({ event, pos }) =>
      redaction.value(renderEvent(event, pos, mainLane, turnOf, requestByPos, toolNames, ids, redaction)),
    jsonChars({ ...base, events: [], nextOffset: matching.length }),
  )
  const out: ListPage & { events: EventListItem[] } = { ...base, events: page.items }
  put(out, 'nextOffset', page.nextOffset)
  return out
}
