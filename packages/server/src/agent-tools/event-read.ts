import type { EventDetail, TraceIds } from '@rivus/estela-rpc'
import type { ContextTokens, ReconstructResult } from '@rivus/estela-schema'
import { capStrings } from '@rivus/estela-kernel'
import {
  FIELD_CHARS,
  iso,
  jsonChars,
  PATH_CHARS,
  PROMPT_CHARS,
  put,
  RESULT_CHARS,
  shown,
  SURFACE_IDS,
  type CutPath,
  type Redaction,
} from './bounds.ts'

/** The view's floor: below this a string says too little to be worth returning. */
const MIN_CHARS = 256
const STEP = 0.75
export const DEFAULT_MAX_CHARS = 2000

interface ShownEvent {
  id: string
  seq: number
  ts: string
  kind: string
  lane: string
  parentId?: string
  requestId?: string
  /** The compaction that removed this event from the model's context. */
  shadowedBy?: string
  /** The log file (with `~` for the home directory) and line the event was read from. */
  source: { file: string; line: number }
  payload: unknown
  /** The parsed log record, with `original: true`. */
  original?: unknown
  /** Why the record could not be read back, with `original: true`. */
  originalUnavailable?: string
  /** Strings and keys cut to `maxChars`, as paths from this object. */
  truncated?: CutPath[]
  /** Parts left out because even at 256 characters per string they would take the result past its size bound. */
  omitted?: ('original' | 'payload')[]
}

export interface EventResult {
  traceId: string
  /** The longest string returned whole: the `maxChars` asked for, or lower when the event did not fit at it. */
  maxChars: number
  event: ShownEvent
}

/**
 * One event whose ids the store showed already, every string cut to `maxChars` and the result kept under its size
 * bound: the cap is lowered in steps of 0.75 down to 256, then the original record (when asked for) and then the
 * payload are left out, and every string is cut to its bound or the cap, whichever is lower, and listed when
 * it was cut. Everything is redacted
 * before anything is cut, so a cut never leaves part of a home path or token behind. `mainLane` is the main lane's
 * id as the tools show it.
 */
export function eventResult(
  traceId: string,
  detail: EventDetail,
  mainLane: string,
  options: { maxChars: number; original: boolean },
  redaction: Redaction,
): EventResult {
  const { $truncated: _view, ...payload }: Record<string, unknown> = detail.payload
  const fields: Omit<ShownEvent, 'payload' | 'original' | 'truncated'> = {
    id: detail.id,
    seq: detail.seq,
    ts: iso(detail.ts),
    kind: detail.kind,
    lane: detail.agentId ?? mainLane,
    source: { file: shown(detail.source.file, PATH_CHARS, redaction).text, line: detail.source.line },
  }
  const parts = redaction.value({ fields, payload, original: options.original ? detail.original : undefined })

  const build = (max: number, omitted: ('original' | 'payload')[]): EventResult => {
    const truncated: CutPath[] = []
    const capped = (part: 'payload' | 'original', value: unknown): unknown => {
      const out = capStrings(value, max)
      truncated.push(...out.truncated.map(path => [part, ...path]))
      return out.value
    }
    const event: ShownEvent = {
      ...parts.fields,
      payload: omitted.includes('payload') ? {} : capped('payload', parts.payload),
    }
    if (parts.original !== undefined && !omitted.includes('original')) {
      event.original = capped('original', parts.original)
    }
    // The log file is a string like any other: cut to its bound or the cap, and listed when it was.
    const file = shown(detail.source.file, Math.min(PATH_CHARS, max), redaction)
    event.source = { file: file.text, line: detail.source.line }
    if (file.cut) {
      truncated.push(['source', 'file'])
    }
    // A reference to another event is a string like any other: cut to the cap, and listed when it was.
    for (const [field, id, bound] of [
      ['parentId', detail.parentId, max],
      ['shadowedBy', detail.shadowedBy, max],
      ['requestId', detail.requestId, Math.min(FIELD_CHARS, max)],
      ['originalUnavailable', options.original ? detail.originalUnavailable : undefined, Math.min(PROMPT_CHARS, max)],
    ] as const) {
      if (id !== undefined) {
        const cut = shown(id, bound, redaction)
        event[field] = cut.text
        if (cut.cut) {
          truncated.push([field])
        }
      }
    }
    if (truncated.length > 0) {
      event.truncated = truncated
    }
    if (omitted.length > 0) {
      event.omitted = omitted
    }
    return { traceId, maxChars: max, event }
  }

  let max = options.maxChars
  let result = build(max, [])
  while (jsonChars(result) > RESULT_CHARS && max > MIN_CHARS) {
    max = Math.max(MIN_CHARS, Math.floor(max * STEP))
    result = build(max, [])
  }
  // Only parts the result holds are left out: `original` when it was asked for, then the payload.
  const steps: ('original' | 'payload')[][] =
    parts.original === undefined ? [['payload']] : [['original'], ['original', 'payload']]
  for (const omitted of steps) {
    if (jsonChars(result) <= RESULT_CHARS) {
      break
    }
    result = build(max, omitted)
  }
  return result
}

interface SurfaceSlot {
  name: string
  status: string
  /** The last `SURFACE_IDS` (or fewer) event ids in this slot. */
  eventIds: string[]
  eventCount: number
  recordedBy?: string
}

export interface SurfaceResult {
  traceId: string
  eventId: string
  /** `full`, or `partial` when a slot is unavailable. */
  completeness: 'full' | 'partial'
  unavailable: string[]
  slots: SurfaceSlot[]
  tokens: ContextTokens[]
  /** The last ids on the model-visible surface, nearest the event; `visibleCount` counts them all. */
  visibleIds: string[]
  visibleCount: number
  /** The last ids a compaction before the event removed. */
  removedIds: string[]
  removedCount: number
  /** Id lists cut to their last entries, as paths. */
  truncated?: CutPath[]
}

/**
 * A reconstruction with every id shown as the tools show it and each id list cut to its last entries (100, halved
 * until the result fits its size bound). The counts say how many there are in all. Throws for a surface
 * `reconstruct` could not build (`completeness: 'unavailable'`).
 */
export function surfaceResult(
  traceId: string,
  surface: ReconstructResult,
  ids: TraceIds,
  redaction: Redaction,
): SurfaceResult {
  // Known-union narrowing: `reconstruct` says `unavailable` only for an event the trace does not hold, and the caller
  // resolves the event before it reconstructs (`eventOf` in register.ts), so that result never reaches a tool's reply.
  if (surface.completeness === 'unavailable') {
    throw new TypeError(`no event ${surface.eventId} in ${traceId}`)
  }
  const { completeness } = surface
  const build = (keep: number): SurfaceResult => {
    const truncated: CutPath[] = []
    const last = (list: readonly string[], path: CutPath): string[] => {
      if (list.length > keep) {
        truncated.push(path)
      }
      return ids.events(list.slice(Math.max(0, list.length - keep)))
    }
    const removed = surface.removedIds ?? []
    const out: SurfaceResult = {
      traceId,
      eventId: ids.event(surface.eventId),
      completeness,
      unavailable: surface.unavailable,
      slots: (surface.slots ?? []).map((slot, index) => {
        const item: SurfaceSlot = {
          name: slot.name,
          status: slot.status,
          eventIds: last(slot.eventIds, ['slots', index, 'eventIds']),
          eventCount: slot.eventIds.length,
        }
        put(item, 'recordedBy', slot.recordedBy === undefined ? undefined : ids.event(slot.recordedBy))
        return item
      }),
      tokens: surface.tokens ?? [],
      visibleIds: last(surface.visibleIds, ['visibleIds']),
      visibleCount: surface.visibleIds.length,
      removedIds: last(removed, ['removedIds']),
      removedCount: removed.length,
    }
    if (truncated.length > 0) {
      out.truncated = truncated
    }
    return redaction.value(out)
  }
  let keep = SURFACE_IDS
  let result = build(keep)
  while (jsonChars(result) > RESULT_CHARS && keep > 1) {
    keep = Math.floor(keep / 2)
    result = build(keep)
  }
  return result
}
