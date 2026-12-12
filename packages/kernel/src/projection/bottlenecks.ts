import type { EventOf, Trace } from '@rivus/estela-schema'
import type { TraceCost } from '../cost/price-trace.ts'
import * as z from 'zod/mini'
import { isWholeRequest, usableDurationMs } from './tokens-per-second.ts'
import { pairToolResults } from './tool-results.ts'

type Call = EventOf<'tool_call'>
type Result = EventOf<'tool_result'>
type Request = EventOf<'request'>

const stringOutput = z.string()

export interface ToolBreakdown {
  first: Call
  calls: number
  paired: number
  /** Results marked as errors, over paired results only. */
  failures: number | undefined
  failureRate: number | undefined
  firstFailure: Result | undefined
  timing: { count: number; totalMs: number; averageMs: number; maxMs: number; slowest: Call } | undefined
  output: { count: number; bytes: number; shortened: boolean; largestBytes: number; largest: Result } | undefined
}

function emptyTool(first: Call): ToolBreakdown {
  return {
    first,
    calls: 0,
    paired: 0,
    failures: undefined,
    failureRate: undefined,
    firstFailure: undefined,
    timing: undefined,
    output: undefined,
  }
}

function recordPair(tool: ToolBreakdown, call: Call, result: Result, encoder: InstanceType<typeof TextEncoder>): void {
  tool.paired += 1
  tool.failures = (tool.failures ?? 0) + Number(result.payload.isError === true)
  tool.failureRate = tool.failures / tool.paired
  // Why: parallel calls can finish in the opposite order from their starts.
  if (result.payload.isError === true && (!tool.firstFailure || result.seq < tool.firstFailure.seq)) {
    tool.firstFailure = result
  }

  // Why: a kit reader can carry the previous timestamp forward. Equal times do not establish a 0 ms run.
  const ms = result.ts - call.ts
  if (call.ts > 0 && ms > 0 && Number.isFinite(new Date(result.ts).getTime())) {
    const timing = (tool.timing ??= { count: 0, totalMs: 0, averageMs: 0, maxMs: ms, slowest: call })
    timing.count += 1
    timing.totalMs += ms
    timing.averageMs = timing.totalMs / timing.count
    if (ms > timing.maxMs) {
      timing.maxMs = ms
      timing.slowest = call
    }
  }

  const { output, $truncated } = result.payload
  if (output == null) {
    return
  }
  const text = z.safeParse(stringOutput, output).data ?? JSON.stringify(output)
  const bytes = encoder.encode(text).byteLength
  const volume = (tool.output ??= { count: 0, bytes: 0, shortened: false, largestBytes: bytes, largest: result })
  volume.count += 1
  volume.bytes += bytes
  volume.shortened ||= $truncated?.some(path => path[0] === 'output') === true
  if (bytes > volume.largestBytes) {
    volume.largestBytes = bytes
    volume.largest = result
  }
}

interface Peak {
  count: number
  value: number
  event: Request
}

function peak(best: Peak | undefined, event: Request, value: number | undefined): Peak | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return best
  }
  if (!best || value > best.value) {
    return { count: (best?.count ?? 0) + 1, value, event }
  }
  best.count += 1
  return best
}

/**
 * Session-wide tool totals and individual request peaks. Reuse the ledger pairs and prices of
 * this same snapshot. Examples keep event identity so a repeated id cannot jump to a different record.
 */
export function projectBottlenecks(trace: Trace, cost: TraceCost, pairs = pairToolResults(trace)) {
  const tools = new Map<string | undefined, ToolBreakdown>()
  const encoder = new TextEncoder()
  let requests = 0
  let aggregates = 0
  let usd: Peak | undefined
  let input: Peak | undefined
  let output: Peak | undefined
  let duration: Peak | undefined
  for (const event of trace.events) {
    if (event.kind === 'tool_call') {
      const { name, $truncated } = event.payload
      const key = name.trim() && !$truncated?.some(path => path[0] === 'name') ? name : undefined
      const tool = tools.get(key) ?? emptyTool(event)
      tools.set(key, tool)
      tool.calls += 1
      const result = pairs.byCall.get(event)
      if (result) {
        recordPair(tool, event, result, encoder)
      }
    } else if (event.kind === 'request') {
      // Why: byOrder retains even an earlier request whose id a later event reuses.
      const price = cost.byOrder[requests + aggregates]
      if (!isWholeRequest(event)) {
        aggregates += 1
        continue
      }
      requests += 1
      const { usage, durationMs } = event.payload
      usd = peak(usd, event, price?.kind === 'priced' ? price.usd : undefined)
      input = peak(input, event, usage?.inputTokens)
      output = peak(output, event, usage?.outputTokens)
      if (usableDurationMs(durationMs)) {
        duration = peak(duration, event, durationMs)
      }
    }
  }
  return {
    tools,
    unpairedResults: pairs.unpaired.length,
    unpairedFailures: pairs.unpaired.filter(result => result.payload.isError === true).length,
    requests,
    aggregates,
    version: cost.version,
    peaks: { usd, input, output, duration },
  }
}
