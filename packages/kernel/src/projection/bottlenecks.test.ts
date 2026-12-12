import type { EventOf, Trace, TraceEvent } from '@rivus/estela-schema'
import { createPricing } from '@rivus/agent-kit/cost'
import { describe, expect, it } from 'vite-plus/test'
import { priceTrace } from '../cost/price-trace.ts'
import { projectBottlenecks } from './bottlenecks.ts'

const source = { file: '0', offset: 0, length: 1, line: 1 }
const pricing = {
  version: 'fixture',
  pricing: createPricing({ m: { input: 1, output: 10, cacheRead: 1, cacheWrite: 1 } }),
}

function call(id: string, ts: number, name = 'Run'): EventOf<'tool_call'> {
  return { id, ts, seq: 0, source, kind: 'tool_call', payload: { name, callId: id } }
}

function result(callId: string, ts: number, output?: unknown, isError?: boolean): EventOf<'tool_result'> {
  return { id: 'out-' + callId, ts, seq: 0, source, kind: 'tool_result', payload: { callId, output, isError } }
}

function request(id: string, payload: EventOf<'request'>['payload']): EventOf<'request'> {
  return { id, ts: 1, seq: 0, source, kind: 'request', payload }
}

function summarize(...events: TraceEvent[]) {
  const trace: Trace = {
    schema: 'estela',
    events: events.map((event, seq) => ({ ...event, seq })),
    agent: 'demo',
    agents: [],
    session: { id: 's' },
    capabilities: [],
    skipped: [],
  }
  return projectBottlenecks(trace, priceTrace(trace, pricing))
}

describe('projectBottlenecks', () => {
  it('counts calls by name across lanes and measures each metric over only the pairs that recorded it', () => {
    const summary = summarize(
      { ...call('a', 10), shadowedBy: 'compaction' },
      call('b', 20),
      result('b', 40, 'abc', true),
      result('a', 60, '中文😀', true),
      { ...call('c', 70), agentId: 'sub' },
      { ...result('c', 70), agentId: 'sub' },
      call('pending', 80),
      result('orphan', 90, 'do not count this', true),
      call('d', 100, 'run'),
    )
    expect([...summary.tools.keys()]).toEqual(['Run', 'run'])
    expect(summary.tools.get('Run')).toMatchObject({
      first: { id: 'a' },
      calls: 4,
      paired: 3,
      failures: 2,
      failureRate: 2 / 3,
      firstFailure: { id: 'out-b' },
      timing: { count: 2, totalMs: 70, averageMs: 35, maxMs: 50, slowest: { id: 'a' } },
      output: { count: 2, bytes: 13, shortened: false, largestBytes: 10, largest: { id: 'out-a' } },
    })
    expect(summary.tools.get('run')).toMatchObject({
      calls: 1,
      paired: 0,
      failures: undefined,
      failureRate: undefined,
      timing: undefined,
      output: undefined,
    })
    expect(summary).toMatchObject({ unpairedResults: 1, unpairedFailures: 1 })
  })

  it('counts empty text as zero, structured output as compact UTF-8 JSON, and only flags output paths', () => {
    const nested = result('b', 9, ['你'])
    nested.payload.$truncated = [['output', 0]]
    const blank = result('c', 12, '')
    blank.payload.$truncated = [['other']]
    const summary = summarize(
      call('a', 1),
      result('a', 5, '1234567'),
      call('b', 5),
      nested,
      call('c', 10, 'Empty'),
      blank,
      call('x', 20, 'Empty'),
      result('x', 30, null),
    )
    expect(summary.tools.get('Run')).toMatchObject({
      timing: { maxMs: 4, slowest: { id: 'a' } },
      output: { count: 2, bytes: 14, largestBytes: 7, largest: { id: 'out-a' }, shortened: true },
    })
    expect(summary.tools.get('Empty')).toMatchObject({
      failures: 0,
      failureRate: 0,
      output: { count: 1, bytes: 0, shortened: false },
    })
  })

  it('drops every invalid timing without dropping the pair, and never attributes a shortened name to its prefix', () => {
    const cut = call('cut', 2)
    cut.payload.$truncated = [['name']]
    const summary = summarize(
      call('a', 0),
      result('a', 50),
      call('b', -1),
      result('b', 3),
      call('c', 7),
      result('c', 4),
      call('d', 10),
      result('d', 10),
      call('e', 10),
      result('e', Number.POSITIVE_INFINITY),
      call('f', Number.NaN),
      result('f', 60),
      cut,
      result('cut', 5),
    )
    expect(summary.tools.get('Run')).toMatchObject({ paired: 6, timing: undefined, output: undefined })
    expect(summary.tools.get(undefined)?.calls).toBe(1)
  })

  it('ranks individual requests across lanes independently, including unpriced usage but excluding aggregates', () => {
    const usage = { inputTokens: 500, outputTokens: 20 }
    const summary = summarize(
      request('s', { model: 'm', granularity: 'session', usage: { inputTokens: 1000, outputTokens: 1000 } }),
      request('a', { model: 'm', usage, durationMs: 42 }),
      { ...request('b', { model: 'other', usage: { inputTokens: 800, outputTokens: 1 } }), agentId: 'sub' },
      request('a', { model: 'm', usage: { outputTokens: 99 }, durationMs: 42 }),
      request('t', { model: 'm', granularity: 'turn', durationMs: 100 }),
    )
    expect(summary.tools.size).toBe(0)
    expect(summary).toMatchObject({
      version: 'fixture',
      requests: 3,
      aggregates: 2,
      peaks: {
        usd: { count: 1, value: 0.0007, event: { seq: 1 } },
        input: { count: 2, value: 800, event: { id: 'b' } },
        output: { count: 3, value: 99, event: { seq: 3 } },
        duration: { count: 2, value: 42, event: { seq: 1 } },
      },
    })
  })

  it('distinguishes zero usage from missing, negative, non-finite and unpriced values', () => {
    const empty = summarize(
      request('missing', {}),
      request('bad', { usage: { inputTokens: -1 }, durationMs: Infinity }),
    )
    expect(empty.peaks).toEqual({ usd: undefined, input: undefined, output: undefined, duration: undefined })
    const zero = summarize(request('free', { usage: { inputTokens: 0, outputTokens: 0 }, durationMs: 0 }))
    expect(zero.peaks.duration).toBeUndefined()
    expect(zero.peaks.usd?.value).toBe(0)
    expect(zero.peaks.output?.value).toBe(0)
    expect(summarize(result('only', 8)).unpairedResults).toBe(1)
  })
})
