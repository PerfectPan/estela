import type { TranscriptEventKind } from '@rivus/agent-kit/transcript'
import type { Trace, TraceEvent } from '@rivus/estela-schema'
import { mainAgentId, projectRequests, projectTurns, type RequestEntry } from '@rivus/estela-kernel'
import type { TraceIds } from '@rivus/estela-rpc'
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

interface EventListItem {
  id: string
  seq: number
  ts: string
  kind: TranscriptEventKind
  lane: string
  turn?: number
  requestId?: string
  shadowedBy?: string
  /** Tool name (`tool_call`, matched `tool_result`) or hook name (`hook`). */
  name?: string
  callId?: string
  isError?: true
  exitCode?: number
  /** Subtype recorded in `payload.type` (`system`, `hook`, `unknown`). */
  subtype?: string
  /** Clipped message or reasoning text (`user`, `assistant`, `reasoning`, `system`). */
  text?: string
  redacted?: true
  model?: string
  finishReason?: string
  inputTokens?: number
  outputTokens?: number
  durationMs?: number
  trigger?: 'auto' | 'manual'
  preTokens?: number
  postTokens?: number
  truncated?: CutPath[]
}

interface EventListQuery {
  turn?: number
  request?: string
  lane?: string
  kind?: TranscriptEventKind
  offset?: number
  limit?: number
}

function setClipped(
  item: EventListItem,
  key: 'name' | 'callId' | 'subtype' | 'text' | 'model' | 'finishReason' | 'requestId' | 'shadowedBy',
  value: string | undefined,
  max: number,
  truncated: CutPath[],
  redaction: Redaction,
): void {
  putShown(item, key, value, max, [key], truncated, redaction)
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
  const item: EventListItem = {
    id: ids.event(event.id),
    seq: event.seq,
    ts: iso(event.ts),
    kind: event.kind,
    lane: ids.lane(event.agentId ?? mainLane),
  }
  put(item, 'turn', turnOf[pos])
  setClipped(item, 'requestId', event.requestId, FIELD_CHARS, truncated, redaction)
  if (event.shadowedBy !== undefined) {
    setClipped(item, 'shadowedBy', ids.reference(event.shadowedBy), FIELD_CHARS, truncated, redaction)
  }

  switch (event.kind) {
    case 'user':
    case 'assistant': {
      setClipped(item, 'text', event.payload.text, PROMPT_CHARS, truncated, redaction)
      break
    }
    case 'reasoning': {
      setClipped(item, 'text', event.payload.text, PROMPT_CHARS, truncated, redaction)
      if (event.payload.redacted === true) {
        item.redacted = true
      }
      break
    }
    case 'tool_call': {
      setClipped(item, 'name', event.payload.name, FIELD_CHARS, truncated, redaction)
      setClipped(item, 'callId', event.payload.callId, FIELD_CHARS, truncated, redaction)
      break
    }
    case 'tool_result': {
      setClipped(item, 'callId', event.payload.callId, FIELD_CHARS, truncated, redaction)
      setClipped(item, 'name', toolNames.get(event.payload.callId), FIELD_CHARS, truncated, redaction)
      if (event.payload.isError === true) {
        item.isError = true
      }
      put(item, 'exitCode', event.payload.exitCode)
      break
    }
    case 'request': {
      const entry = requestByPos.get(pos)
      setClipped(item, 'model', entry?.model ?? event.payload.model, FIELD_CHARS, truncated, redaction)
      setClipped(item, 'finishReason', event.payload.finishReason, FIELD_CHARS, truncated, redaction)
      put(item, 'inputTokens', entry?.inputTokens)
      put(item, 'outputTokens', entry?.outputTokens)
      put(item, 'durationMs', entry?.durationMs ?? event.payload.durationMs)
      break
    }
    case 'compaction': {
      put(item, 'trigger', event.payload.trigger)
      put(item, 'preTokens', event.payload.preTokens)
      put(item, 'postTokens', event.payload.postTokens)
      break
    }
    case 'system': {
      setClipped(item, 'subtype', event.payload.type, FIELD_CHARS, truncated, redaction)
      setClipped(item, 'text', event.payload.text, PROMPT_CHARS, truncated, redaction)
      break
    }
    case 'hook': {
      setClipped(item, 'subtype', event.payload.type, FIELD_CHARS, truncated, redaction)
      setClipped(item, 'name', event.payload.name, FIELD_CHARS, truncated, redaction)
      put(item, 'exitCode', event.payload.exitCode)
      break
    }
    case 'unknown': {
      setClipped(item, 'subtype', event.payload.type, FIELD_CHARS, truncated, redaction)
      break
    }
  }

  if (truncated.length > 0) {
    item.truncated = truncated
  }
  return item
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
