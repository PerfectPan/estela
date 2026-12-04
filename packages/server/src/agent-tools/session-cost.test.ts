import type { Trace } from '@rivus/estela-schema'
import { snapshotPricing } from '@rivus/estela-kernel'
import { TraceIds } from '@rivus/estela-rpc'
import { describe, expect, it } from 'vite-plus/test'
import { jsonChars, RESULT_CHARS } from './bounds.ts'
import { sessionCost } from './session-cost.ts'

const source = (line: number) => ({ file: 'f.jsonl', offset: 0, length: 1, line })
const same = <T>(value: T): T => value
const plain = { value: same, text: (text: string) => text }

const trace: Trace = {
  schema: 'estela',
  agent: 'test',
  session: { id: 's-cost' },
  capabilities: ['requests', 'usage', 'subagents'],
  agents: [{ id: 'main' }, { id: 'sub', parentId: 'main', title: 'Helper' }],
  events: [
    { id: 'u1', seq: 0, ts: 1, kind: 'user', payload: { text: 'Turn 0' }, source: source(1) },
    {
      id: 'r1',
      seq: 1,
      ts: 2,
      kind: 'request',
      requestId: 'r1',
      payload: {
        model: 'claude-sonnet-4-5-20250929',
        usage: { inputTokens: 1000, cacheReadTokens: 400, outputTokens: 200 },
      },
      source: source(2),
    },
    {
      id: 'r2',
      seq: 2,
      ts: 3,
      kind: 'request',
      agentId: 'sub',
      requestId: 'r2',
      payload: { model: 'unlisted-model-xyz', usage: { inputTokens: 500, outputTokens: 100 } },
      source: source(3),
    },
    { id: 'u2', seq: 3, ts: 4, kind: 'user', payload: { text: 'Turn 1' }, source: source(4) },
    {
      id: 'r3',
      seq: 4,
      ts: 5,
      kind: 'request',
      requestId: 'r3',
      payload: { model: 'unlisted-model-xyz', usage: { inputTokens: 0, outputTokens: 0 } },
      source: source(5),
    },
    {
      id: 'r4',
      seq: 5,
      ts: 6,
      kind: 'request',
      requestId: 'r4',
      payload: {},
      source: source(6),
    },
  ],
  skipped: [],
}

describe('sessionCost', () => {
  it('returns list-price totals, cache hit rate, unpriced reasons/models, and 0-token = $0', () => {
    const ids = new TraceIds(trace, () => true)
    const summary = sessionCost(trace, 't1', ids, {}, plain)
    expect(summary.pricesVersion).toBe(snapshotPricing().version)
    expect(summary.total.requests).toBe(4)
    expect(summary.total.priced).toBe(2)
    expect(summary.total.unpricedRequests).toBe(2)
    expect(summary.total.costUsd).toBeGreaterThan(0)
    expect(summary.total.shares).toBeDefined()
    expect(summary.total.cacheHitRate).toBeCloseTo(0.4)
    expect(summary.total.unpricedByReason).toEqual({ 'no-usage': 1, 'no-price': 1 })
    expect(summary.total.unpricedModels).toEqual(['unlisted-model-xyz'])
    expect(summary.laneCount).toBe(2)
    expect(summary.lanes[0]).toMatchObject({ id: 'main', requests: 3, priced: 2, unpricedRequests: 1 })
    expect(summary.lanes[1]).toMatchObject({ id: 'sub', title: 'Helper', requests: 1, priced: 0, unpricedRequests: 1 })
    // Never $0 when no request on the lane was priced.
    expect(summary.lanes[1]!.costUsd).toBeUndefined()
  })

  it('supports turn and request breakdowns with lane and turn filters', () => {
    const ids = new TraceIds(trace, () => true)
    const byTurn = sessionCost(trace, 't1', ids, { groupBy: 'turn' }, plain)
    expect(byTurn.turnTotal).toBe(2)
    expect(byTurn.turns).toHaveLength(2)
    expect(byTurn.turns![0]).toMatchObject({ index: 0, promptEventId: 'u1', prompt: 'Turn 0', requests: 2, priced: 1 })
    // Turn 1 has one 0-token request ($0) and one no-usage request (unpriced).
    expect(byTurn.turns![1]).toMatchObject({ index: 1, requests: 2, priced: 1, unpricedRequests: 1, costUsd: 0 })

    const byReq = sessionCost(trace, 't1', ids, { groupBy: 'request', lane: 'main', turn: 1 }, plain)
    expect(byReq.requestTotal).toBe(2)
    expect(byReq.requests).toEqual([
      expect.objectContaining({ id: 'r3', lane: 'main', turn: 1, status: 'priced', costUsd: 0 }),
      expect.objectContaining({ id: 'r4', lane: 'main', turn: 1, status: 'unpriced', unpricedReason: 'no-usage' }),
    ])
  })

  it('omits costUsd for an empty session, rejects unknown lanes, and keeps many lanes within RESULT_CHARS', () => {
    const empty: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-empty' },
      capabilities: [],
      agents: [{ id: 'main' }],
      events: [],
      skipped: [],
    }
    const emptyIds = new TraceIds(empty, () => true)
    const emptyOut = sessionCost(empty, 't0', emptyIds, {}, plain)
    expect(emptyOut.total).toEqual({ requests: 0, priced: 0, unpricedRequests: 0 })
    expect(emptyOut.lanes).toEqual([])
    expect(() => sessionCost(empty, 't0', emptyIds, { lane: 'nope' }, plain)).toThrow('no lane nope in t0')

    const manyLanes: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-many' },
      capabilities: ['requests'],
      agents: [
        { id: 'main' },
        ...Array.from({ length: 80 }, (_, index) => ({
          id: `sub-${index}`,
          parentId: 'main',
          title: `Worker ${index} ${'t'.repeat(180)}`,
        })),
      ],
      events: Array.from({ length: 80 }, (_, index) => ({
        id: `req-${index}`,
        seq: index,
        ts: index + 1,
        kind: 'request' as const,
        agentId: `sub-${index}`,
        requestId: `req-${index}`,
        payload: {},
        source: source(index + 1),
      })),
      skipped: [],
    }
    const manyOut = sessionCost(manyLanes, 'tm', new TraceIds(manyLanes, () => true), { groupBy: 'request' }, plain)
    expect(manyOut.laneCount).toBe(80)
    expect(manyOut.truncated).toContainEqual(['lanes'])
    expect(jsonChars(manyOut)).toBeLessThanOrEqual(RESULT_CHARS)
  })
})
