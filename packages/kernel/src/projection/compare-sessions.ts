import type { EventOf, Trace } from '@rivus/estela-schema'
import type { TracePricing } from '../cost/price-trace.ts'
import type { ToolBreakdown } from './bottlenecks.ts'
import { priceTrace } from '../cost/price-trace.ts'
import { laneOf, mainAgentId } from '../trace/lanes.ts'
import { projectBottlenecks } from './bottlenecks.ts'
import { fold } from './fold.ts'
import { isWholeRequest, requestTokensPerSecond } from './tokens-per-second.ts'

function nonnegative(value: number | undefined): number | undefined {
  return value !== undefined && value >= 0 && Number.isFinite(value) ? value : undefined
}

function reading(value: number | undefined, recorded = 0, total = 0, shortened = false) {
  return {
    value: nonnegative(value),
    partial: recorded < total ? { recorded, total } : undefined,
    shortened,
  }
}

type Reading = ReturnType<typeof reading>
type Request = EventOf<'request'>

/** A partial sum or peak is useful on its own, but cannot establish a difference between whole runs. */
function compare(a: Reading, b: Reading, comparable = true) {
  const delta =
    comparable
    && !a.partial
    && !b.partial
    && !a.shortened
    && !b.shortened
    && a.value !== undefined
    && b.value !== undefined
      ? b.value - a.value
      : undefined
  return { a, b, delta }
}

function toolDiff(name: string | undefined, a: ToolBreakdown | undefined, b: ToolBreakdown | undefined) {
  // Why: two truncated or absent names do not establish that the calls were to the same tool.
  const metric = (read: (tool: ToolBreakdown) => Reading) =>
    compare(a ? read(a) : reading(undefined), b ? read(b) : reading(undefined), name !== undefined)
  return {
    name,
    calls: metric(tool => reading(tool.calls)),
    paired: metric(tool => reading(tool.paired)),
    failures: metric(tool => reading(tool.failures)),
    failureRate: metric(tool => reading(tool.failureRate)),
    elapsed: metric(tool => reading(tool.timing?.totalMs, tool.timing?.count ?? 0, tool.paired)),
    bytes: metric(tool => reading(tool.output?.bytes, tool.output?.count ?? 0, tool.paired, tool.output?.shortened)),
  }
}

/** Input samples keep their request positions even when a count is missing. A marker is a boundary between calls. */
function mainContext(trace: Trace) {
  const main = mainAgentId(trace)
  const input: (number | undefined)[] = []
  const compactions: number[] = []
  const usage = trace.capabilities.includes('usage')
  const compact = trace.capabilities.includes('compaction')
  for (const event of trace.events) {
    if (laneOf(event, main) !== main) {
      continue
    }
    if (event.kind === 'request' && isWholeRequest(event)) {
      input.push(usage ? nonnegative(event.payload.usage?.inputTokens) : undefined)
    } else if (compact && event.kind === 'compaction') {
      compactions.push(input.length)
    }
  }
  return { input, compactions }
}

function shortenedModel({ payload }: Request, name?: string) {
  return payload.$truncated?.some(path =>
    name === undefined ? path[0] === 'model' : path[0] === 'usageByModel' && path[1] === name && path.length === 2,
  )
}

function modelsOf(records: Request[]) {
  const models = new Set<string>()
  for (const event of records) {
    const { payload } = event
    if (payload.model?.trim() && !shortenedModel(event)) {
      models.add(payload.model)
    }
    for (const name of Object.keys(payload.usageByModel ?? {})) {
      if (name.trim() && !shortenedModel(event, name)) {
        models.add(name)
      }
    }
  }
  return [...models]
}

function invalidUsage(usage: Request['payload']['usage']) {
  return (
    usage
    && [
      usage.inputTokens,
      usage.outputTokens,
      usage.cacheReadTokens,
      usage.cacheWriteTokens,
      usage.cacheWrite1hTokens,
    ].some(value => value !== undefined && nonnegative(value) === undefined)
  )
}

// Why: a cut model id can match another price. Keep an unpriced entry in its original position for peak coverage.
function forPricing(event: Request): Request {
  const { usage, usageByModel, pricingMultiplier } = event.payload
  const split = Object.entries(usageByModel ?? {})
  if (invalidUsage(usage) || split.some(([, part]) => invalidUsage(part.usage))) {
    return { ...event, payload: {} }
  }
  if (
    (pricingMultiplier !== undefined && nonnegative(pricingMultiplier) === undefined)
    || (split.length ? split.some(([name]) => shortenedModel(event, name)) : shortenedModel(event))
  ) {
    return { ...event, payload: split.length ? {} : { usage } }
  }
  return event
}

function durationOf(trace: Trace, records: Request[], summary: ReturnType<typeof fold>) {
  // Why: fold prefers turn clocks (including tool time). They cannot be subtracted from model time.
  const markers = trace.events.flatMap(event =>
    event.kind === 'system' && event.payload.type === 'turn_duration' ? [event.payload.durationMs] : [],
  )
  const timed = markers.some(ms => ms !== undefined)
  const durations = timed ? markers : records.map(event => event.payload.durationMs)
  const count = durations.filter(ms => nonnegative(ms) !== undefined).length
  const scopes = new Set(records.map(event => event.payload.granularity ?? 'request'))
  const basis = timed ? 'turn' : scopes.size === 1 ? scopes.values().next().value : undefined
  const valid = durations.every(ms => ms === undefined || nonnegative(ms) !== undefined)
  const total = timed ? Math.max(markers.length, summary.turns ?? 0) : records.length
  return { basis, amount: reading(valid ? summary.durationMs : undefined, count, total) }
}

function snapshot(trace: Trace, pricing: TracePricing) {
  const summary = fold(trace)
  const records = trace.events.filter(event => event.kind === 'request')
  const cost = priceTrace({ ...trace, events: records.map(forPricing) }, pricing)
  const { tools, requests, aggregates, peaks, unpairedResults } = projectBottlenecks(trace, cost)
  const usage = trace.capabilities.includes('usage')
  const tokens = (field: 'inputTokens' | 'outputTokens') => {
    const amounts = records.map(event => event.payload.usage?.[field])
    const valid = amounts.every(value => value === undefined || nonnegative(value) !== undefined)
    return reading(
      valid ? summary[field] : undefined,
      amounts.filter(value => value !== undefined).length,
      records.length,
    )
  }
  const speedCount = records.filter(event => requestTokensPerSecond(event) !== undefined).length
  const cacheCount = cost.byOrder.filter(
    ({ tokens }) => tokens.inputTokens !== undefined && tokens.cacheReadTokens !== undefined,
  ).length
  const validCache = cost.byOrder.every(
    ({ tokens: { inputTokens, cacheReadTokens } }) =>
      cacheReadTokens === undefined
      || inputTokens === undefined
      || (cacheReadTokens >= 0 && cacheReadTokens <= inputTokens),
  )
  const rate = cost.total.cacheHitRate
  const peak = (key: keyof typeof peaks, enabled: boolean) =>
    reading(enabled ? peaks[key]?.value : undefined, peaks[key]?.count ?? 0, requests)
  const { title, cwd, startedAt } = trace.session
  return {
    info: {
      agent: trace.agent,
      agentVersion: trace.agentVersion,
      title,
      cwd,
      startedAt:
        startedAt !== undefined && startedAt > 0 && Number.isFinite(new Date(startedAt).getTime())
          ? startedAt
          : undefined,
      models: modelsOf(records),
      capabilities: trace.capabilities,
      aggregates,
      skipped: trace.skipped.reduce((total, entry) => total + (entry.count ?? 1), 0),
      unpairedResults,
      context: mainContext(trace),
    },
    turns: reading(summary.turns),
    // Why: an aggregate can include preceding sibling calls. Its modelCalls cannot be added to the request count.
    requests: reading(summary.requests === undefined || (aggregates > 0 && !requests) ? undefined : requests),
    input: tokens('inputTokens'),
    output: tokens('outputTokens'),
    duration: durationOf(trace, records, summary),
    speed: reading(summary.tokensPerSecond, speedCount, requests),
    compactions: reading(summary.compactions),
    subagents: reading(summary.subagents),
    failedTools: reading(trace.events.some(event => event.kind === 'tool_result') ? summary.failedTools : undefined),
    usd: reading(usage ? cost.total.usd : undefined, usage ? cost.total.priced : 0, records.length),
    cache: reading(usage && validCache ? rate : undefined, cacheCount, records.length),
    peaks: {
      input: peak('input', usage),
      output: peak('output', usage),
      duration: peak('duration', trace.capabilities.includes('durations')),
      usd: peak('usd', usage),
    },
    tools,
  }
}

/** Two independent snapshots at one list-price version. Differences always run from A to B. */
export function compareSessions(first: Trace, second: Trace, pricing: TracePricing) {
  const a = snapshot(first, pricing)
  const b = snapshot(second, pricing)
  const names = new Set([...a.tools.keys(), ...b.tools.keys()])
  const tools = [...names].map(name => toolDiff(name, a.tools.get(name), b.tools.get(name)))
  const calls = (tool: (typeof tools)[number]) => (tool.calls.a.value ?? 0) + (tool.calls.b.value ?? 0)
  tools.sort((x, y) => {
    const order = calls(y) - calls(x)
    if (order || x.name === y.name) {
      return order
    }
    return x.name !== undefined && (y.name === undefined || x.name < y.name) ? -1 : 1
  })
  return {
    a: {
      ...a.info,
      durationBasis: a.duration.basis,
      unique: a.info.capabilities.filter(key => !b.info.capabilities.includes(key)),
    },
    b: {
      ...b.info,
      durationBasis: b.duration.basis,
      unique: b.info.capabilities.filter(key => !a.info.capabilities.includes(key)),
    },
    version: pricing.version,
    totals: {
      usd: compare(a.usd, b.usd),
      cache: compare(a.cache, b.cache),
      input: compare(a.input, b.input),
      output: compare(a.output, b.output),
      duration: compare(
        a.duration.amount,
        b.duration.amount,
        a.duration.basis !== undefined && a.duration.basis === b.duration.basis,
      ),
      speed: compare(a.speed, b.speed),
      turns: compare(a.turns, b.turns),
      requests: compare(a.requests, b.requests),
      compactions: compare(a.compactions, b.compactions),
      subagents: compare(a.subagents, b.subagents),
      failedTools: compare(a.failedTools, b.failedTools),
    },
    peaks: {
      input: compare(a.peaks.input, b.peaks.input),
      output: compare(a.peaks.output, b.peaks.output),
      duration: compare(a.peaks.duration, b.peaks.duration),
      usd: compare(a.peaks.usd, b.peaks.usd),
    },
    tools,
  }
}

export type SessionComparison = ReturnType<typeof compareSessions>
