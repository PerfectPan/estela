import type { Trace } from '@rivus/estela-schema'
import { snapshotPricing } from '@rivus/estela-kernel'
import { TraceIds } from '@rivus/estela-core'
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
    if (!('turns' in byTurn)) {
      throw new Error('expected turn breakdown')
    }
    expect(byTurn.turnTotal).toBe(2)
    expect(byTurn.turns).toHaveLength(2)
    expect(byTurn.turns[0]).toMatchObject({ index: 0, promptEventId: 'u1', prompt: 'Turn 0', requests: 2, priced: 1 })
    // Turn 1 has one 0-token request ($0) and one no-usage request (unpriced).
    expect(byTurn.turns[1]).toMatchObject({ index: 1, requests: 2, priced: 1, unpricedRequests: 1, costUsd: 0 })

    const byReq = sessionCost(trace, 't1', ids, { groupBy: 'request', lane: 'main', turn: 1 }, plain)
    if (!('requests' in byReq)) {
      throw new Error('expected request breakdown')
    }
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

  it('reconciles total, lanes, turns, and requests when two request events share an id', () => {
    const dup: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-dup-cost' },
      capabilities: ['requests', 'usage', 'subagents'],
      agents: [{ id: 'main' }, { id: 'sub', parentId: 'main' }],
      events: [
        { id: 'u0', seq: 0, ts: 1, kind: 'user', payload: { text: 'Main turn' }, source: source(1) },
        {
          id: 'dup',
          seq: 1,
          ts: 2,
          kind: 'request',
          requestId: 'r-main',
          payload: { model: 'unlisted', usage: { inputTokens: 0, outputTokens: 0 } },
          source: source(2),
        },
        { id: 'u1', seq: 2, ts: 3, kind: 'user', payload: { text: 'Sub turn' }, source: source(3) },
        {
          id: 'dup',
          seq: 3,
          ts: 4,
          kind: 'request',
          agentId: 'sub',
          requestId: 'r-sub',
          payload: {},
          source: source(4),
        },
      ],
      skipped: [],
    }
    const ids = new TraceIds(dup, () => true)
    const summary = sessionCost(dup, 'td', ids, {}, plain)
    expect(summary.total).toMatchObject({
      requests: 2,
      priced: 1,
      unpricedRequests: 1,
      costUsd: 0,
      unpricedByReason: { 'no-usage': 1 },
    })
    expect(summary.lanes).toEqual([
      expect.objectContaining({ id: 'main', requests: 1, priced: 1, unpricedRequests: 0, costUsd: 0 }),
      expect.objectContaining({
        id: 'sub',
        requests: 1,
        priced: 0,
        unpricedRequests: 1,
        unpricedByReason: { 'no-usage': 1 },
      }),
    ])
    expect(summary.lanes[1]!.costUsd).toBeUndefined()

    const byReq = sessionCost(dup, 'td', ids, { groupBy: 'request' }, plain)
    if (!('requests' in byReq)) {
      throw new Error('expected request breakdown')
    }
    expect(byReq.requestTotal).toBe(2)
    expect(byReq.requests).toEqual([
      expect.objectContaining({ id: 'dup', lane: 'main', turn: 0, status: 'priced', costUsd: 0 }),
      expect.objectContaining({ id: 'dup', lane: 'sub', turn: 1, status: 'unpriced', unpricedReason: 'no-usage' }),
    ])

    const byTurnAll = sessionCost(dup, 'td', ids, { groupBy: 'turn' }, plain)
    if (!('turns' in byTurnAll)) {
      throw new Error('expected turn breakdown')
    }
    expect(byTurnAll.turnTotal).toBe(2)
    expect(byTurnAll.turns).toEqual([
      expect.objectContaining({ index: 0, requests: 1, priced: 1, costUsd: 0 }),
      expect.objectContaining({
        index: 1,
        requests: 1,
        priced: 0,
        unpricedRequests: 1,
        unpricedByReason: { 'no-usage': 1 },
      }),
    ])

    // Filtering turns by lane excludes turns that have no requests on that lane.
    const mainTurns = sessionCost(dup, 'td', ids, { groupBy: 'turn', lane: 'main' }, plain)
    if (!('turns' in mainTurns)) {
      throw new Error('expected turn breakdown')
    }
    expect(mainTurns.turnTotal).toBe(1)
    expect(mainTurns.turns.map(turn => turn.index)).toEqual([0])

    const subTurns = sessionCost(dup, 'td', ids, { groupBy: 'turn', lane: 'sub' }, plain)
    if (!('turns' in subTurns)) {
      throw new Error('expected turn breakdown')
    }
    expect(subTurns.turnTotal).toBe(1)
    expect(subTurns.turns.map(turn => turn.index)).toEqual([1])

    const emptyTurn = sessionCost(dup, 'td', ids, { groupBy: 'turn', lane: 'sub', turn: 0 }, plain)
    if (!('turns' in emptyTurn)) {
      throw new Error('expected turn breakdown')
    }
    expect(emptyTurn.turnTotal).toBe(0)
    expect(emptyTurn.turns).toEqual([])
  })

  it('reports all four unpriced reasons and paginates turn and request breakdowns within RESULT_CHARS', () => {
    const reasons: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-reasons' },
      capabilities: ['requests', 'usage'],
      agents: [{ id: 'main' }],
      events: [
        {
          id: 'r-no-usage',
          seq: 0,
          ts: 1,
          kind: 'request',
          payload: { model: 'claude-sonnet-4-5-20250929' },
          source: source(1),
        },
        {
          id: 'r-incomplete',
          seq: 1,
          ts: 2,
          kind: 'request',
          payload: { model: 'claude-sonnet-4-5-20250929', usage: { inputTokens: 100 } },
          source: source(2),
        },
        {
          id: 'r-no-model',
          seq: 2,
          ts: 3,
          kind: 'request',
          payload: { usage: { inputTokens: 100, outputTokens: 10 } },
          source: source(3),
        },
        {
          id: 'r-no-price',
          seq: 3,
          ts: 4,
          kind: 'request',
          payload: { model: 'custom-unlisted', usage: { inputTokens: 100, outputTokens: 10 } },
          source: source(4),
        },
      ],
      skipped: [],
    }
    const ids = new TraceIds(reasons, () => true)
    const out = sessionCost(reasons, 'tr', ids, { groupBy: 'request' }, plain)
    expect(out.total.costUsd).toBeUndefined()
    expect(out.total.unpricedByReason).toEqual({
      'no-usage': 1,
      'incomplete-usage': 1,
      'no-model': 1,
      'no-price': 1,
    })
    if (!('requests' in out)) {
      throw new Error('expected request breakdown')
    }
    expect(out.requests.map(item => [item.id, item.status === 'unpriced' ? item.unpricedReason : undefined])).toEqual([
      ['r-no-usage', 'no-usage'],
      ['r-incomplete', 'incomplete-usage'],
      ['r-no-model', 'no-model'],
      ['r-no-price', 'no-price'],
    ])

    // Large turn breakdown stays within RESULT_CHARS and paginates with nextOffset.
    const manyTurns: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-many-turns' },
      capabilities: ['requests'],
      agents: [{ id: 'main' }],
      events: Array.from({ length: 180 }, (_, index) => [
        {
          id: `u-${index}`,
          seq: index * 2,
          ts: index * 2 + 1,
          kind: 'user' as const,
          payload: { text: `Prompt ${index} ${'p'.repeat(280)}` },
          source: source(index * 2 + 1),
        },
        {
          id: `r-${index}`,
          seq: index * 2 + 1,
          ts: index * 2 + 2,
          kind: 'request' as const,
          payload: {},
          source: source(index * 2 + 2),
        },
      ]).flat(),
      skipped: [],
    }
    const page1 = sessionCost(
      manyTurns,
      'tmt',
      new TraceIds(manyTurns, () => true),
      { groupBy: 'turn', limit: 200 },
      plain,
    )
    if (!('turns' in page1)) {
      throw new Error('expected turn breakdown')
    }
    expect(page1.turnTotal).toBe(180)
    expect(jsonChars(page1)).toBeLessThanOrEqual(RESULT_CHARS)
    expect(page1.nextOffset).toBe(page1.turns.length)
    expect(page1.nextOffset).toBeLessThan(180)
  })
})
