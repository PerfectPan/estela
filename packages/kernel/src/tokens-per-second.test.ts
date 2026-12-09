import type { EventOf, TraceEventPayloads } from '@rivus/estela-schema'
import { describe, expect, it } from 'vite-plus/test'
import { pairedTokensPerSecond, requestTokensPerSecond, tokensPerSecond } from './tokens-per-second.ts'

const source = { file: 'fixture.json', offset: 0, length: 1, line: 1 }

function request(payload: TraceEventPayloads['request'], id = 'r'): EventOf<'request'> {
  return { id, seq: 0, ts: 0, source, kind: 'request', payload }
}

describe('tokensPerSecond', () => {
  it('is outputTokens * 1000 / durationMs, the output tokens including reasoning', () => {
    expect(tokensPerSecond(85, 2000)).toBe(42.5)
    expect(tokensPerSecond(0, 1000)).toBe(0)
  })

  it('is undefined for an output count that is missing, negative or not finite', () => {
    expect(tokensPerSecond(undefined, 1000)).toBeUndefined()
    expect(tokensPerSecond(-1, 1000)).toBeUndefined()
    expect(tokensPerSecond(Number.NaN, 1000)).toBeUndefined()
    expect(tokensPerSecond(Number.POSITIVE_INFINITY, 1000)).toBeUndefined()
    expect(tokensPerSecond(Number.NEGATIVE_INFINITY, 1000)).toBeUndefined()
  })

  it('is undefined for a duration that is missing, not above 0 or not finite', () => {
    expect(tokensPerSecond(100, undefined)).toBeUndefined()
    expect(tokensPerSecond(100, 0)).toBeUndefined()
    expect(tokensPerSecond(100, -5)).toBeUndefined()
    expect(tokensPerSecond(100, Number.NaN)).toBeUndefined()
    expect(tokensPerSecond(100, Number.POSITIVE_INFINITY)).toBeUndefined()
    expect(tokensPerSecond(100, Number.NEGATIVE_INFINITY)).toBeUndefined()
  })

  it('is undefined when finite inputs overflow the computed rate to a non-finite value', () => {
    expect(tokensPerSecond(1, 1e-308)).toBeUndefined()
    expect(tokensPerSecond(10, Number.MIN_VALUE)).toBeUndefined()
    expect(tokensPerSecond(Number.MAX_VALUE, 1)).toBeUndefined()
    expect(tokensPerSecond(Number.MAX_VALUE, 1000)).toBeUndefined()
    expect(tokensPerSecond(0, 1e-308)).toBe(0)
  })
})

describe('requestTokensPerSecond', () => {
  it('reads the request payload', () => {
    expect(requestTokensPerSecond(request({ usage: { outputTokens: 42, reasoningTokens: 7 }, durationMs: 1000 }))).toBe(
      42,
    )
    expect(requestTokensPerSecond(request({ durationMs: 1000 }))).toBeUndefined()
    expect(requestTokensPerSecond(request({ usage: { outputTokens: 42 }, durationMs: 0 }))).toBeUndefined()
    expect(requestTokensPerSecond(request({ usage: { outputTokens: 42 }, durationMs: 1e-308 }))).toBeUndefined()
  })

  it('is undefined for a turn or session aggregate', () => {
    expect(
      requestTokensPerSecond(request({ usage: { outputTokens: 42 }, durationMs: 1000, granularity: 'turn' })),
    ).toBeUndefined()
    expect(
      requestTokensPerSecond(request({ usage: { outputTokens: 42 }, durationMs: 1000, granularity: 'session' })),
    ).toBeUndefined()
    expect(
      requestTokensPerSecond(request({ usage: { outputTokens: 42 }, durationMs: 1000, granularity: 'request' })),
    ).toBe(42)
  })
})

describe('pairedTokensPerSecond', () => {
  it('sums the paired tokens and the paired milliseconds, so each request weighs by its duration', () => {
    const rate = pairedTokensPerSecond([
      request({ usage: { outputTokens: 10 }, durationMs: 100 }, 'a'),
      request({ usage: { outputTokens: 10 }, durationMs: 9900 }, 'b'),
    ])
    expect(rate).toBe(2)
    // The mean of the two rates, 100 and 100 / 99, which the summed work does not give.
    expect(rate).not.toBe((100 + 100 / 99) / 2)
  })

  it('leaves a request that lacks either figure out of both sums, and an aggregate out entirely', () => {
    const rate = pairedTokensPerSecond([
      request({ usage: { outputTokens: 1000 } }, 'no-duration'),
      request({ durationMs: 1000 }, 'no-output'),
      request({ usage: { outputTokens: 1000 }, durationMs: 1000, granularity: 'turn' }, 'turn'),
      request({ usage: { outputTokens: 1000 }, durationMs: 1000, granularity: 'session' }, 'session'),
      request({ usage: { outputTokens: 30 }, durationMs: 500 }, 'paired'),
    ])
    expect(rate).toBe(60)
  })

  it('is undefined when nothing paired, and 0 when a paired request output nothing', () => {
    expect(pairedTokensPerSecond([])).toBeUndefined()
    expect(pairedTokensPerSecond([request({ usage: { outputTokens: 1 } })])).toBeUndefined()
    expect(pairedTokensPerSecond([request({ usage: { outputTokens: 0 }, durationMs: 500 })])).toBe(0)
  })

  it('is undefined when paired totals or the combined rate overflow to Infinity', () => {
    expect(pairedTokensPerSecond([request({ usage: { outputTokens: 10 }, durationMs: 1e-308 })])).toBeUndefined()
    expect(
      pairedTokensPerSecond([request({ usage: { outputTokens: 1 }, durationMs: Number.MIN_VALUE })]),
    ).toBeUndefined()
    expect(
      pairedTokensPerSecond([
        request({ usage: { outputTokens: Number.MAX_VALUE }, durationMs: 1000 }, 'a'),
        request({ usage: { outputTokens: Number.MAX_VALUE }, durationMs: 1000 }, 'b'),
      ]),
    ).toBeUndefined()
    expect(
      pairedTokensPerSecond([
        request({ usage: { outputTokens: 100 }, durationMs: Number.MAX_VALUE }, 'a'),
        request({ usage: { outputTokens: 100 }, durationMs: Number.MAX_VALUE }, 'b'),
      ]),
    ).toBeUndefined()
  })
})
