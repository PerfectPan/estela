import type { EventOf, Trace, TraceEvent } from '@rivus/estela-schema'
import { mainAgentId, promptStarts, recordUserStart, requestUsage, shadowedIn } from '../trace/lanes.ts'
import { pairedTokensPerSecond } from './tokens-per-second.ts'

/** A ledger row: one event, or one run of consecutive `hook` events. */
export type TurnRow = { type: 'event'; eventId: string } | { type: 'hooks'; eventIds: string[]; count: number }

export interface TurnTotals {
  events: number
  requests: number
  /** Sum over requests that recorded it; `undefined` when none did. */
  inputTokens?: number
  outputTokens?: number
  failedTools: number
  /** From a `turn_duration` marker in the turn, else the sum of request durations; `undefined` when neither is recorded. */
  durationMs?: number
  /**
   * Output tokens per second over the turn's requests that pair their own output tokens with their own duration;
   * a `turn_duration` marker never enters it. `undefined` when no request paired.
   */
  tokensPerSecond?: number
}

export interface Turn {
  /** 0-based. Turn 0 has no prompt when events precede the first prompt. */
  index: number
  /** The main-lane prompt that starts this turn. */
  promptEventId?: string
  startTs: number
  endTs: number
  /** Every event in the turn, any lane, in trace order. */
  eventIds: string[]
  rows: TurnRow[]
  totals: TurnTotals
}

function addKnown(total: number | undefined, value: number | undefined): number | undefined {
  if (value === undefined) {
    return total
  }
  return (total ?? 0) + value
}

function totalsOf(events: TraceEvent[]): TurnTotals {
  const totals: TurnTotals = { events: events.length, requests: 0, failedTools: 0 }
  const requests: EventOf<'request'>[] = []
  let marked: number | undefined
  let requestDuration: number | undefined
  for (const event of events) {
    if (event.kind === 'request') {
      totals.requests += 1
      requests.push(event)
      const usage = requestUsage(event)
      const input = addKnown(totals.inputTokens, usage.inputTokens)
      if (input !== undefined) {
        totals.inputTokens = input
      }
      const output = addKnown(totals.outputTokens, usage.outputTokens)
      if (output !== undefined) {
        totals.outputTokens = output
      }
      requestDuration = addKnown(requestDuration, event.payload.durationMs)
    } else if (event.kind === 'tool_result' && event.payload.isError === true) {
      totals.failedTools += 1
    } else if (event.kind === 'system' && event.payload.type === 'turn_duration') {
      marked = addKnown(marked, event.payload.durationMs)
    }
  }
  const duration = marked ?? requestDuration
  if (duration !== undefined) {
    totals.durationMs = duration
  }
  const rate = pairedTokensPerSecond(requests)
  if (rate !== undefined) {
    totals.tokensPerSecond = rate
  }
  return totals
}

/** Consecutive `hook` events become one row with a count. */
export function foldHookRuns(events: readonly TraceEvent[]): TurnRow[] {
  const rows: TurnRow[] = []
  for (const event of events) {
    const last = rows.at(-1)
    if (event.kind === 'hook') {
      if (last?.type === 'hooks') {
        last.eventIds.push(event.id)
        last.count += 1
      } else {
        rows.push({ type: 'hooks', eventIds: [event.id], count: 1 })
      }
      continue
    }
    rows.push({ type: 'event', eventId: event.id })
  }
  return rows
}

function turnOf(index: number, events: TraceEvent[], prompt?: TraceEvent): Turn {
  const turn: Turn = {
    index,
    startTs: events[0]!.ts,
    endTs: events.at(-1)!.ts,
    eventIds: events.map(event => event.id),
    rows: foldHookRuns(events),
    totals: totalsOf(events),
  }
  if (prompt) {
    turn.promptEventId = prompt.id
  }
  return turn
}

/**
 * Events grouped by turn. A turn starts at a main-lane prompt and holds every
 * event, on any lane, until the next one. Subagent work falls in the turn that
 * spawned it.
 */
export function projectTurns(trace: Trace): Turn[] {
  const mainId = mainAgentId(trace)
  // The kit marks a prompt record's host blocks (IDE context, system reminders)
  // `injected` per block, so the block `isPrompt` accepts can sit behind them, and
  // a record can open with a tool_result from the previous call. A record with an
  // accepted block starts its turn at its first user-kind event; the tool_result
  // stays with its call's turn, and `promptEventId` still points at the accepted
  // block, the user's text.
  const accepted = promptStarts(trace, mainId)
  const starts = new Map<string, TraceEvent>()
  let next = 0
  for (let at = 0; at < trace.events.length; at++) {
    const event = trace.events[at]!
    if (accepted[next] !== undefined && accepted[next]!.id === event.id) {
      starts.set(trace.events[recordUserStart(trace.events, at)]!.id, event)
      next += 1
    }
  }
  const turns: Turn[] = []
  let current: TraceEvent[] = []
  let prompt: TraceEvent | undefined
  for (const event of trace.events) {
    const start = starts.get(event.id)
    if (start !== undefined && current.length > 0) {
      turns.push(turnOf(turns.length, current, prompt))
      current = []
    }
    if (start !== undefined) {
      prompt = start
    }
    current.push(event)
  }
  if (current.length > 0) {
    turns.push(turnOf(turns.length, current, prompt))
  }
  return turns
}

/**
 * Events the model no longer sees: `shadowedBy` names a compaction that is in
 * the trace and, when `atEventId` is given, at or before that event.
 */
export function hiddenAfterCompaction(trace: Trace, atEventId?: string): Set<string> {
  if (atEventId === undefined) {
    return shadowedIn(trace.events)
  }
  const at = trace.events.findIndex(event => event.id === atEventId)
  return at < 0 ? new Set() : shadowedIn(trace.events.slice(0, at + 1))
}
