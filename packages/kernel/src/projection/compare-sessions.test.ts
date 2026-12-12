import type { EventOf, Trace, TraceEvent } from '@rivus/estela-schema'
import { createPricing } from '@rivus/agent-kit/cost'
import { describe, expect, it } from 'vite-plus/test'
import { compareSessions } from './compare-sessions.ts'

const pricing = {
  version: 'fixture',
  pricing: createPricing({ m: { input: 1, output: 10, cacheRead: 1, cacheWrite: 1 } }),
}
const base = { id: 'reused', ts: 1, seq: 0, source: { file: '0', offset: 0, length: 1, line: 1 } }

function trace(...events: TraceEvent[]): Trace {
  return {
    schema: 'estela',
    agent: 'fixture',
    session: { id: 's' },
    capabilities: ['requests', 'usage', 'durations', 'compaction', 'subagents'],
    agents: [{ id: 'root' }],
    events: events.map((event, seq) => ({ ...event, seq, source: { ...event.source, line: seq + 1 } })),
    skipped: [],
  }
}

function request(
  inputTokens?: number,
  outputTokens?: number,
  fields: EventOf<'request'>['payload'] = {},
): EventOf<'request'> {
  return { ...base, kind: 'request', payload: { model: 'm', usage: { inputTokens, outputTokens }, ...fields } }
}

function call(name: string, ts = 10): EventOf<'tool_call'> {
  return { ...base, ts, kind: 'tool_call', payload: { name, callId: name } }
}

function result(callId: string, ts: number, output?: string, isError?: boolean): EventOf<'tool_result'> {
  return { ...base, ts, kind: 'tool_result', payload: { callId, output, isError } }
}

describe('compareSessions', () => {
  it('uses one price table for both snapshots and keeps the direction on swapping equal and unequal figures', () => {
    const prompt = { ...base, kind: 'user', payload: { text: 'go' } } as const
    const first = trace(prompt, request(1000, 10, { durationMs: 1000 }))
    first.session = { id: 'a', title: 'Alpha', cwd: '/work/a', startedAt: 42 }
    first.agentVersion = '2.1'
    const second = trace(prompt, prompt, request(2000, 30, { durationMs: 2000 }), request(500, 10, { durationMs: 500 }))
    second.agents.push({ id: 'child', parentId: 'root' })
    const before = structuredClone([first, second])
    const diff = compareSessions(first, second, pricing)
    expect(diff.a).toMatchObject({
      agent: 'fixture',
      agentVersion: '2.1',
      title: 'Alpha',
      cwd: '/work/a',
      startedAt: 42,
      models: ['m'],
    })
    expect(diff.version).toBe('fixture')
    expect(diff.totals).toMatchObject({
      turns: { delta: 1 },
      requests: { delta: 1 },
      input: { delta: 1500 },
      output: { delta: 30 },
      duration: { delta: 1500 },
      speed: { a: { value: 10 }, b: { value: 16 }, delta: 6 },
      compactions: { delta: 0 },
      subagents: { delta: 1 },
      cache: { delta: undefined },
    })
    expect(diff.totals.usd.delta).toBeCloseTo(0.0018, 9)
    expect(diff.peaks.input.delta).toBe(1000)
    expect(diff.peaks.duration.delta).toBe(1000)
    const reversed = compareSessions(second, first, pricing)
    expect(reversed.totals.input.delta).toBe(-1500)
    expect(reversed.totals.usd.delta).toBe(-diff.totals.usd.delta!)
    expect(compareSessions(first, second, pricing)).toEqual(diff)
    expect([first, second]).toEqual(before)
  })

  it('distinguishes real zeroes from missing capabilities, fields and invalid input', () => {
    const first = trace(request(0, 0, { durationMs: 1 }))
    const second = trace(request(800, 50, { durationMs: 5 }))
    second.capabilities = ['reasoning']
    second.session.startedAt = 1e30
    const diff = compareSessions(first, second, pricing)
    expect(diff.a.unique).toEqual(first.capabilities)
    expect(diff.b.unique).toEqual(['reasoning'])
    expect(diff.b.startedAt).toBeUndefined()
    for (const key of ['input', 'output', 'speed', 'compactions', 'subagents', 'usd'] as const) {
      expect(diff.totals[key]).toMatchObject({ a: { value: 0 }, b: { value: undefined }, delta: undefined })
    }
    expect(diff.totals.requests.b.value).toBeUndefined()
    expect(diff.totals.failedTools.a.value).toBeUndefined()
    expect(diff.peaks.input.b.value).toBeUndefined()
    expect(diff.b.context.input).toEqual([undefined])
    const bad = compareSessions(first, trace(request(-1, Infinity, { durationMs: -1 }), request(10, 5)), pricing)
    for (const key of ['input', 'output', 'duration'] as const) {
      expect(bad.totals[key].b.value).toBeUndefined()
      expect(bad.totals[key].delta).toBeUndefined()
    }
    expect(compareSessions(first, trace(), pricing).totals.usd.b.value).toBeUndefined()
  })

  it('shows partial recorded values and unpriced counts, never a complete delta for partial coverage', () => {
    const hit = request(0, 0, { usage: { inputTokens: 1000, cacheReadTokens: 400, outputTokens: 2 }, durationMs: 100 })
    const miss = request(3000, 1, { model: 'unknown' })
    const a = trace(hit, miss, request(1))
    const diff = compareSessions(a, trace(hit), pricing)
    expect(diff.a.models).toEqual(['m', 'unknown'])
    expect(diff.totals.usd.a.value).toBeCloseTo(0.00102, 9)
    expect(diff.totals.usd.a.partial).toEqual({ recorded: 1, total: 3 })
    expect(diff.totals.cache.a.value).toBe(0.4)
    expect(diff.totals.output.a.partial).toEqual({ recorded: 2, total: 3 })
    expect(diff.totals.input.delta).toBe(-3001)
    for (const key of ['usd', 'cache', 'duration', 'speed', 'output'] as const) {
      expect(diff.totals[key].delta).toBeUndefined()
    }
    expect(diff.peaks.usd.delta).toBeUndefined()
    const other = request(1, 1, { usage: { inputTokens: 100, cacheReadTokens: 70, outputTokens: 1 } })
    expect(compareSessions(trace(hit), trace(other), pricing).totals.cache.delta).toBeCloseTo(0.3)
    expect(compareSessions(trace(miss), trace(miss), pricing).totals.usd).toMatchObject({
      a: { value: undefined, partial: { recorded: 0, total: 1 } },
      delta: undefined,
    })
  })

  it('does not price a shortened model prefix or let invalid usage cancel a real charge', () => {
    const shortened = request(2000, 8)
    shortened.payload.$truncated = [['model']]
    const split = request(3000, 9, {
      model: undefined,
      usageByModel: { m: { usage: { inputTokens: 3000, outputTokens: 9 } } },
    })
    split.payload.$truncated = [['usageByModel', 'm']]
    const bad = request(-100, 100)
    const good = request(1000, 1)
    const diff = compareSessions(trace(shortened, split, bad, good), trace(good), pricing)
    expect(diff.totals.usd.a.value).toBeCloseTo(0.00101, 9)
    expect(diff.totals.usd.a.partial).toEqual({ recorded: 1, total: 4 })
    expect(diff.totals.usd.delta).toBeUndefined()
    expect(diff.peaks.usd.a.partial).toEqual({ recorded: 1, total: 4 })
    expect(diff.peaks.usd.delta).toBeUndefined()
    const cut = compareSessions(trace(shortened, split), trace(good), pricing)
    expect(cut.a.models).toEqual([])
    expect(cut.totals.input.delta).toBe(-4000)
    expect(cut.totals.usd.a.value).toBeUndefined()
    expect(shortened.payload.model).toBe('m')
  })

  it('keeps main-lane gaps and compactions in log order while peaks include children but never aggregates', () => {
    const boundary = { ...base, kind: 'compaction', payload: {} } as const
    const turn = request(90_000, 10_000, { granularity: 'turn', modelCalls: 3, durationMs: 8888 })
    const session = request(70_000, 1000, {
      granularity: 'session',
      usageByModel: { other: { usage: { inputTokens: 70_000, outputTokens: 1000 } } },
    })
    const a = trace(
      request(400, 10),
      { ...request(500, 80), agentId: 'child' },
      { ...boundary, agentId: 'child' },
      request(undefined, 7),
      turn,
      boundary,
      request(0, 1),
      session,
    )
    const diff = compareSessions(a, trace(session), pricing)
    expect(diff.a.context).toEqual({ input: [400, undefined, 0], compactions: [2] })
    expect(diff.b.context.input).toEqual([])
    expect(diff.a.aggregates).toBe(2)
    expect(diff.b.models).toEqual(['m', 'other'])
    expect(diff.totals.requests).toMatchObject({ a: { value: 4 }, b: { value: undefined }, delta: undefined })
    expect(diff.peaks.input.a.value).toBe(500)
    expect(diff.peaks.output.a.value).toBe(80)
    expect(diff.peaks.duration.a.value).toBeUndefined()
    expect(diff.peaks.usd.b.value).toBeUndefined()
    expect(diff.totals.speed.a.value).toBeUndefined()
  })

  it('does not subtract turn clocks from request time', () => {
    const r = request(2, 1, { durationMs: 100 })
    const turn = trace(r, { ...base, kind: 'system', payload: { type: 'turn_duration', durationMs: 400 } })
    const diff = compareSessions(turn, trace(r), pricing)
    expect(diff.a.durationBasis).toBe('turn')
    expect(diff.b.durationBasis).toBe('request')
    expect(diff.totals.duration).toMatchObject({ a: { value: 400 }, b: { value: 100 }, delta: undefined })
    expect(diff.peaks.duration.delta).toBe(0)
  })

  it('matches exact tool names across lanes, leaves absent tools missing and separates unmatched failures', () => {
    const a = trace(call('Read'), result('Read', 30, '字', true), call('run'), result('orphan', 40, '', true))
    const b = trace(call('Read'), result('Read', 60, ''), call('Run'))
    const diff = compareSessions(a, b, pricing)
    expect(diff.tools.map(row => row.name)).toEqual(['Read', 'Run', 'run'])
    expect(diff.tools[0]).toMatchObject({
      calls: { delta: 0 },
      paired: { delta: 0 },
      failures: { delta: -1 },
      failureRate: { delta: -1 },
      elapsed: { delta: 30 },
      bytes: { a: { value: 3 }, b: { value: 0 }, delta: -3 },
    })
    expect(diff.a.unpairedResults).toBe(1)
    expect(diff.totals.failedTools.delta).toBe(-2)
    expect(diff.tools[1]).toMatchObject({
      calls: { a: { value: undefined }, b: { value: 1 }, delta: undefined },
      paired: { b: { value: 0 } },
      failures: { b: { value: undefined } },
    })
    expect(diff.tools[2]?.calls.b.value).toBeUndefined()
    expect(compareSessions(b, a, pricing).tools.map(row => row.name)).toEqual(['Read', 'Run', 'run'])
  })

  it('marks shortened output and withholds differences for short, incomplete and unidentified measurements', () => {
    const shortened = result('x', 30, 'visible')
    shortened.payload.$truncated = [['output']]
    const a = trace(call('x'), shortened, call(''), call('y'), result('y', 10), call('y'), result('y', 20, 'ok'))
    const b = trace(call('x'), result('x', 40, 'visible'), call(''), call('y'), result('y', 20, 'ok'))
    const { tools } = compareSessions(a, b, pricing)
    expect(tools.find(row => row.name === 'x')?.bytes).toMatchObject({
      a: { value: 7, shortened: true },
      b: { value: 7, shortened: false },
      delta: undefined,
    })
    const y = tools.find(row => row.name === 'y')!
    for (const metric of [y.bytes, y.elapsed]) {
      expect(metric.a.partial).toEqual({ recorded: 1, total: 2 })
      expect(metric.delta).toBeUndefined()
    }
    expect(tools.find(row => row.name === undefined)?.calls.delta).toBeUndefined()
  })
})
