import type { TranscriptEventKind } from '@rivus/agent-kit/transcript'
import type { Trace, TraceEvent, TraceEventPayloads } from '@rivus/estela-schema'
import { describe, expect, it } from 'vite-plus/test'
import { downsample, fold, summaryOf } from './fold.ts'

const source = { file: 'fixture.json', offset: 0, length: 1, line: 1 }

/** An event's id, a kind with that kind's payload, and any other fields. */
type EventInput = Partial<Omit<TraceEvent, 'kind' | 'payload'>> & { id: string } & {
    [K in TranscriptEventKind]: { kind: K; payload: TraceEventPayloads[K] }
  }[TranscriptEventKind]

function event(input: EventInput): TraceEvent {
  return { seq: 0, ts: 0, source, ...input }
}

function trace(partial: Partial<Trace> & Pick<Trace, 'events' | 'capabilities'>): Trace {
  return {
    schema: 'estela',
    agent: 'demo',
    session: { id: 's' },
    agents: [{ id: 'main' }],
    skipped: [],
    ...partial,
  }
}

describe('fold', () => {
  it('leaves undeclared capability numbers undefined', () => {
    const summary = fold(
      trace({
        capabilities: [],
        events: [
          event({ id: 'u', kind: 'user', payload: {} }),
          event({ id: 'r', kind: 'request', payload: { usage: { inputTokens: 3, outputTokens: 1 }, durationMs: 5 } }),
          event({ id: 't', kind: 'tool_result', payload: { callId: 'c', isError: true } }),
        ],
      }),
    )
    expect(summary.turns).toBe(1)
    expect(summary.failedTools).toBe(1)
    expect(summary.requests).toBeUndefined()
    expect(summary.inputTokens).toBeUndefined()
    expect(summary.outputTokens).toBeUndefined()
    expect(summary.durationMs).toBeUndefined()
    expect(summary.contextShape).toBeUndefined()
  })

  it('counts a turn only for a real main-lane user prompt', () => {
    const summary = fold(
      trace({
        capabilities: [],
        agents: [{ id: 'main' }, { id: 'child', parentId: 'main' }],
        events: [
          event({ id: 'u', kind: 'user', payload: {} }),
          event({ id: 'm', kind: 'user', payload: { meta: true } }),
          event({ id: 'c', kind: 'user', payload: { compactSummary: true } }),
          event({ id: 'k', kind: 'user', payload: { command: true } }),
          event({ id: 'i', kind: 'user', payload: { injected: true } }),
          event({ id: 's', kind: 'user', payload: {}, agentId: 'child' }),
          event({ id: 'u-block', kind: 'user', payload: {} }),
          event({ id: 'n', kind: 'user', payload: { continued: true }, source: { ...source, line: 3 } }),
          event({ id: 'v', kind: 'user', payload: {}, source: { ...source, line: 2 } }),
        ],
      }),
    )
    expect(summary.turns).toBe(2)
  })

  it('sums turn durations, and request durations only when no turn has one', () => {
    const request = event({ id: 'r', kind: 'request', payload: { durationMs: 7 } })
    const turn = event({ id: 't', kind: 'system', payload: { type: 'turn_duration', durationMs: 40 } })
    expect(fold(trace({ capabilities: ['durations'], events: [request, turn] })).durationMs).toBe(40)
    expect(fold(trace({ capabilities: ['durations'], events: [request] })).durationMs).toBe(7)
  })

  it('sums declared usage and downsamples the context shape', () => {
    const events = Array.from({ length: 121 }, (_, index) =>
      event({
        id: `r${index}`,
        kind: 'request',
        payload: { usage: { inputTokens: index, outputTokens: 1 } },
      }),
    )
    const summary = fold(trace({ capabilities: ['requests', 'usage'], events }))
    expect(summary.requests).toBe(121)
    expect(summary.inputTokens).toBe((120 * 121) / 2)
    expect(summary.contextShape).toHaveLength(120)
    expect(summary.contextShape?.[0]).toBe(0)
    expect(summary.contextShape?.[119]).toBe(120)
    expect(downsample([1, 2, 3], 10)).toEqual([1, 2, 3])
  })
})

describe('fold tokensPerSecond', () => {
  const request = (id: string, payload: Partial<TraceEventPayloads['request']> = {}) =>
    event({ id, kind: 'request', payload })
  const paired = [
    request('r1', { usage: { outputTokens: 100 }, durationMs: 2000 }),
    request('r2', { usage: { outputTokens: 50 }, durationMs: 1000 }),
  ]

  it('divides the paired output tokens by the paired milliseconds, never averaging the rates', () => {
    // (100 + 50) * 1000 / (2000 + 1000) = 50, where the mean of 50 and 50 would hide the weighting.
    expect(fold(trace({ capabilities: ['usage', 'durations'], events: paired })).tokensPerSecond).toBe(50)
    const weighted = [
      request('a', { usage: { outputTokens: 100 }, durationMs: 1000 }),
      request('b', { usage: { outputTokens: 300 }, durationMs: 3000 }),
    ]
    // 400 * 1000 / 4000 = 100; the mean of the rates (100, 100) agrees, but a heavier request pulls it.
    expect(fold(trace({ capabilities: ['usage', 'durations'], events: weighted })).tokensPerSecond).toBe(100)
    const skewed = [
      request('a', { usage: { outputTokens: 10 }, durationMs: 100 }),
      request('b', { usage: { outputTokens: 10 }, durationMs: 9900 }),
    ]
    // 20 * 1000 / 10000 = 2, not the mean of 100 and ~1.
    expect(fold(trace({ capabilities: ['usage', 'durations'], events: skewed })).tokensPerSecond).toBe(2)
  })

  it('is undefined without the usage or the durations capability, whatever the requests record', () => {
    expect(fold(trace({ capabilities: ['usage'], events: paired })).tokensPerSecond).toBeUndefined()
    expect(fold(trace({ capabilities: ['durations'], events: paired })).tokensPerSecond).toBeUndefined()
    expect(fold(trace({ capabilities: [], events: paired })).tokensPerSecond).toBeUndefined()
  })

  it('pairs only requests with usable output tokens and their own positive duration, and never a turn duration', () => {
    const events = [
      ...paired,
      // Output tokens without a duration add to neither sum.
      request('r3', { usage: { outputTokens: 1000 } }),
      // A duration without output tokens adds to neither sum.
      request('r4', { usage: { inputTokens: 5 }, durationMs: 5000 }),
      // Zero and negative durations never pair.
      request('r5', { usage: { outputTokens: 1000 }, durationMs: 0 }),
      request('r6', { usage: { outputTokens: 1000 }, durationMs: -1 }),
      // Negative and non-finite output never pairs.
      request('r7', { usage: { outputTokens: -5 }, durationMs: 100 }),
      request('r8', { usage: { outputTokens: Number.NaN }, durationMs: 100 }),
      request('r9', { usage: { outputTokens: Number.POSITIVE_INFINITY }, durationMs: 100 }),
      request('r10', { usage: { outputTokens: 1000 }, durationMs: Number.POSITIVE_INFINITY }),
      // A turn or session aggregate is no request.
      request('r11', { usage: { outputTokens: 1000 }, durationMs: 10, granularity: 'turn' }),
      request('r12', { usage: { outputTokens: 1000 }, durationMs: 10, granularity: 'session' }),
      // An explicit request granularity pairs like an absent one.
      request('r13', { usage: { outputTokens: 10 }, durationMs: 1000, granularity: 'request' }),
      // A recorded turn duration is wall clock, tool time included.
      event({ id: 'd1', kind: 'system', payload: { type: 'turn_duration', durationMs: 500000 } }),
    ]
    const summary = fold(trace({ capabilities: ['usage', 'durations'], events }))
    expect(summary.tokensPerSecond).toBe(40)
    expect(summary.durationMs).toBe(500000)
  })

  it('is undefined, never 0, NaN or Infinity, when no request paired', () => {
    const events = [
      request('r1', { usage: { outputTokens: 100 } }),
      request('r2', { usage: { outputTokens: 100 }, durationMs: 10, granularity: 'turn' }),
      event({ id: 'd1', kind: 'system', payload: { type: 'turn_duration', durationMs: 500 } }),
    ]
    const summary = fold(trace({ capabilities: ['usage', 'durations'], events }))
    expect(summary.tokensPerSecond).toBeUndefined()
    expect(summaryOf(summary)).not.toHaveProperty('tokensPerSecond')
    expect(fold(trace({ capabilities: ['usage', 'durations'], events: [] })).tokensPerSecond).toBeUndefined()
  })

  it('keeps 0 for a paired request that output nothing', () => {
    const summary = fold(
      trace({
        capabilities: ['usage', 'durations'],
        events: [request('r1', { usage: { outputTokens: 0 }, durationMs: 500 })],
      }),
    )
    expect(summary.tokensPerSecond).toBe(0)
  })

  it('omits tokensPerSecond when an extreme tiny duration would overflow the rate to Infinity', () => {
    const summary = fold(
      trace({
        capabilities: ['usage', 'durations'],
        events: [request('r1', { usage: { outputTokens: 10 }, durationMs: 1e-308 })],
      }),
    )
    expect(summary.tokensPerSecond).toBeUndefined()
    expect(summaryOf(summary)).not.toHaveProperty('tokensPerSecond')
    expect(JSON.parse(JSON.stringify(summaryOf(summary)))).not.toHaveProperty('tokensPerSecond')
  })

  it('summaryOf copies tokensPerSecond and leaves it out when absent', () => {
    const summary = fold(trace({ capabilities: ['usage', 'durations'], events: paired }))
    expect(summaryOf(summary).tokensPerSecond).toBe(50)
    const none = fold(
      trace({ capabilities: ['usage', 'durations'], events: [request('r1', { usage: { outputTokens: 1 } })] }),
    )
    expect(summaryOf(none)).not.toHaveProperty('tokensPerSecond')
    expect(summaryOf({ turns: 1 })).toEqual({ turns: 1 })
  })

  it('summaryOf omits non-finite and negative tokensPerSecond while keeping 0 and positive rates', () => {
    for (const bad of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, -1]) {
      const copy = summaryOf({ turns: 1, tokensPerSecond: bad })
      expect(copy).not.toHaveProperty('tokensPerSecond')
      expect(copy).toEqual({ turns: 1 })
    }
    expect(summaryOf({ turns: 1, tokensPerSecond: 0 })).toEqual({ turns: 1, tokensPerSecond: 0 })
    expect(summaryOf({ turns: 1, tokensPerSecond: 42.5 })).toEqual({ turns: 1, tokensPerSecond: 42.5 })
  })
})
