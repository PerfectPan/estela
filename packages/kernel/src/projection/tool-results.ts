import type { EventOf, Trace } from '@rivus/estela-schema'
import { laneOf, mainAgentId } from '../trace/lanes.ts'

type Call = EventOf<'tool_call'>
type Result = EventOf<'tool_result'>

interface Pending {
  call: Call | undefined
  count: number
}

/** Pair in log order, by lane and complete call id. Each event belongs to at most one pair. */
export function pairToolResults(trace: Trace) {
  const main = mainAgentId(trace)
  const pending = new Map<string, Map<string, Pending>>()
  const byCall = new Map<Call, Result>()
  const unpaired: Result[] = []
  for (const event of trace.events) {
    if (event.kind !== 'tool_call' && event.kind !== 'tool_result') {
      continue
    }
    const { callId, $truncated } = event.payload
    if (!callId.trim() || $truncated?.some(path => path[0] === 'callId')) {
      if (event.kind === 'tool_result') {
        unpaired.push(event)
      }
      continue
    }
    const lane = laneOf(event, main)
    const calls = pending.get(lane) ?? new Map<string, Pending>()
    const open = calls.get(callId)
    if (event.kind === 'tool_call') {
      // Why: sequential reuse is safe. Overlapping calls with one id cannot be distinguished,
      // so leave the whole overlapping group unmatched until all its results have passed.
      if (open) {
        open.call = undefined
        open.count += 1
      } else {
        calls.set(callId, { call: event, count: 1 })
        pending.set(lane, calls)
      }
    } else if (!open || event.payload.orphan) {
      unpaired.push(event)
    } else {
      if (open.call) {
        byCall.set(open.call, event)
      } else {
        unpaired.push(event)
      }
      open.count -= 1
      if (!open.count) {
        calls.delete(callId)
      }
    }
  }
  return { byCall, unpaired }
}
