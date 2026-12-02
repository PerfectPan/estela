import type { TranscriptEventKind } from '@rivus/agent-kit/transcript'
import type { Trace, TraceEvent, TraceEventPayloads } from '@rivus/estela-schema'
import { describe, expect, it } from 'vite-plus/test'
import { projectLanes, projectRequests } from './project-timeline.ts'
import { foldHookRuns, hiddenAfterCompaction, projectTurns } from './project-turns.ts'

type KindAndPayload = { [K in TranscriptEventKind]: { kind: K; payload: TraceEventPayloads[K] } }[TranscriptEventKind]

/** A kind with that kind's payload. */
function on<K extends TranscriptEventKind>(
  kind: K,
  payload: TraceEventPayloads[K],
): { kind: K; payload: TraceEventPayloads[K] } {
  return { kind, payload }
}

type Spec = [
  id: string,
  event: KindAndPayload,
  extra?: Partial<Omit<TraceEvent, 'kind' | 'payload'>> & { line?: number },
]

function synthetic(specs: Spec[]): Trace {
  const events = specs.map(([id, event, extra = {}], seq): TraceEvent => {
    const { line, ...rest } = extra
    return {
      id,
      seq,
      ts: seq * 10,
      ...event,
      source: { file: 'session.jsonl', offset: 0, length: 1, line: line ?? seq + 1 },
      ...rest,
    }
  })
  return {
    schema: 'estela',
    agent: 'test',
    session: { id: 's' },
    capabilities: ['requests', 'usage', 'compaction', 'compactionTokens', 'subagents'],
    agents: [{ id: 'main' }, { id: 'sub', parentId: 'main', spawnEventId: 't1', title: 'Helper' }],
    events,
    skipped: [],
  }
}

const trace = synthetic([
  ['pre', on('system', { text: 'setup' })],
  ['p1', on('user', { text: 'Fix it' }), { line: 2 }],
  ['p1b', on('user', { text: 'and test' }), { line: 2 }],
  ['r1', on('request', { model: 'm', usage: { inputTokens: 100, outputTokens: 10 } }), { requestId: 'r1' }],
  ['a1', on('assistant', { text: 'ok' }), { requestId: 'r1', shadowedBy: 'k1' }],
  ['t1', on('tool_call', { callId: 'c1', name: 'bash' }), { requestId: 'r1', shadowedBy: 'k1' }],
  ['h1', on('hook', { type: 'hook' })],
  ['h2', on('hook', { type: 'hook' })],
  ['x1', on('tool_result', { callId: 'c1', isError: true })],
  ['s1', on('user', { text: 'Sub task' }), { agentId: 'sub' }],
  ['r2', on('request', { model: 'm' }), { agentId: 'sub', requestId: 'r2' }],
  ['k1', on('compaction', { trigger: 'auto', preTokens: 1000, postTokens: 100 })],
  ['h3', on('hook', { type: 'hook' })],
  ['inj', on('user', { text: '<env>', injected: true })],
  ['p2', on('user', { text: 'Next' })],
  ['r3', on('request', { usage: { inputTokens: 40 }, durationMs: 7 }), { requestId: 'r3' }],
  ['d2', on('system', { type: 'turn_duration', durationMs: 500 })],
])

describe('projectRequests', () => {
  it('lists every request with recorded numbers only and its member events', () => {
    const requests = projectRequests(trace)
    expect(requests.map(entry => entry.id)).toEqual(['r1', 'r2', 'r3'])
    expect(requests[0]).toEqual({
      id: 'r1',
      seq: 3,
      ts: 30,
      agentId: 'main',
      model: 'm',
      inputTokens: 100,
      outputTokens: 10,
      eventIds: ['a1', 't1'],
    })
    expect(requests[1]).toEqual({ id: 'r2', seq: 10, ts: 100, agentId: 'sub', model: 'm', eventIds: [] })
    expect(requests[1]).not.toHaveProperty('inputTokens')
    expect(requests[2]).toMatchObject({ agentId: 'main', inputTokens: 40, durationMs: 7 })
    expect(requests[2]).not.toHaveProperty('outputTokens')
  })

  it('rates a request by its own output tokens over its own duration, when both are usable and it is one whole request', () => {
    const requests = projectRequests(
      synthetic([
        ['a', on('request', { usage: { outputTokens: 85 }, durationMs: 2000 })],
        // Output tokens without a duration, and a duration without output tokens, give no rate.
        ['b', on('request', { usage: { outputTokens: 85 } })],
        ['c', on('request', { durationMs: 2000 })],
        ['d', on('request', { usage: { outputTokens: 85 }, durationMs: 0 })],
        ['t', on('request', { usage: { outputTokens: 85 }, durationMs: 2000, granularity: 'turn' })],
        ['s', on('request', { usage: { outputTokens: 85 }, durationMs: 2000, granularity: 'session' })],
        ['w', on('request', { usage: { outputTokens: 85 }, durationMs: 2000, granularity: 'request' })],
      ]),
    )
    expect(requests.map(entry => entry.tokensPerSecond)).toEqual([
      42.5,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      42.5,
    ])
    expect(requests[1]).not.toHaveProperty('tokensPerSecond')
  })
})

describe('projectLanes', () => {
  it('draws the main lane and one lane per subagent with requests and markers', () => {
    const lanes = projectLanes(trace)
    expect(lanes.map(lane => [lane.id, lane.depth])).toEqual([
      ['main', 0],
      ['sub', 1],
    ])
    const [main, sub] = lanes
    expect(sub).toMatchObject({ parentId: 'main', spawnEventId: 't1', title: 'Helper' })
    expect(main!.requests.map(entry => entry.id)).toEqual(['r1', 'r3'])
    expect(sub!.requests.map(entry => entry.id)).toEqual(['r2'])
    expect(main!.markers).toEqual([
      { kind: 'prompt', eventId: 'p1', ts: 10 },
      { kind: 'failed-tool', eventId: 'x1', ts: 80, callId: 'c1', name: 'bash' },
      { kind: 'compaction', eventId: 'k1', ts: 110, trigger: 'auto', preTokens: 1000, postTokens: 100 },
      { kind: 'prompt', eventId: 'p2', ts: 140 },
    ])
    expect(sub!.markers).toEqual([{ kind: 'prompt', eventId: 's1', ts: 90 }])
  })

  it('omits compaction tokens the agent did not record and adds lanes seen only on events', () => {
    const lanes = projectLanes({
      ...synthetic([
        ['k', on('compaction', {})],
        ['o', on('assistant', {}), { agentId: 'orphan' }],
      ]),
      agents: [],
    })
    expect(lanes.map(lane => lane.id)).toEqual(['main', 'orphan'])
    expect(lanes[0]!.markers).toEqual([{ kind: 'compaction', eventId: 'k', ts: 0 }])
    expect(lanes[1]!.depth).toBe(1)
  })
  it('marks a subagent whose log the session records but could not read as unavailable, with no events', () => {
    const lanes = projectLanes({
      ...synthetic([['u', on('user', { text: 'go' })]]),
      agents: [{ id: 'main' }, { id: 'lost', parentId: 'main', unavailable: true }, { id: 'kept', parentId: 'main' }],
    })
    expect(lanes.map(lane => [lane.id, lane.unavailable])).toEqual([
      ['main', undefined],
      ['lost', true],
      ['kept', undefined],
    ])
    expect(lanes[1]).toMatchObject({ requests: [], markers: [] })
  })
})

describe('projectTurns', () => {
  it('groups by main-lane prompt, folds hook runs, and totals each turn', () => {
    const turns = projectTurns(trace)
    expect(turns.map(turn => [turn.index, turn.promptEventId])).toEqual([
      [0, undefined],
      [1, 'p1'],
      [2, 'p2'],
    ])
    expect(turns[0]!.eventIds).toEqual(['pre'])
    const turn = turns[1]!
    expect(turn.eventIds[0]).toBe('p1')
    expect(turn.eventIds.at(-1)).toBe('inj')
    expect(turn.rows).toEqual([
      { type: 'event', eventId: 'p1' },
      { type: 'event', eventId: 'p1b' },
      { type: 'event', eventId: 'r1' },
      { type: 'event', eventId: 'a1' },
      { type: 'event', eventId: 't1' },
      { type: 'hooks', eventIds: ['h1', 'h2'], count: 2 },
      { type: 'event', eventId: 'x1' },
      { type: 'event', eventId: 's1' },
      { type: 'event', eventId: 'r2' },
      { type: 'event', eventId: 'k1' },
      { type: 'hooks', eventIds: ['h3'], count: 1 },
      { type: 'event', eventId: 'inj' },
    ])
    expect(turn.totals).toEqual({ events: 13, requests: 2, inputTokens: 100, outputTokens: 10, failedTools: 1 })
    expect(turn.startTs).toBe(10)
    expect(turn.endTs).toBe(130)
    expect(turns[2]!.totals).toEqual({ events: 3, requests: 1, inputTokens: 40, failedTools: 0, durationMs: 500 })
  })

  it('falls back to request durations and returns no turns for an empty trace', () => {
    const turns = projectTurns(
      synthetic([
        ['p', on('user', {})],
        ['r', on('request', { durationMs: 3 })],
        ['r2', on('request', { durationMs: 4 })],
      ]),
    )
    expect(turns[0]!.totals.durationMs).toBe(7)
    expect(projectTurns(synthetic([]))).toEqual([])
  })

  it('rates a turn by its paired requests and never by its turn duration', () => {
    const turns = projectTurns(
      synthetic([
        ['p', on('user', {})],
        // 100 over 1000 ms and 300 over 3000 ms: 400 * 1000 / 4000.
        ['a', on('request', { usage: { outputTokens: 100 }, durationMs: 1000 })],
        ['b', on('request', { usage: { outputTokens: 300 }, durationMs: 3000 })],
        // Unpaired requests and aggregates stay out of both sums.
        ['c', on('request', { usage: { outputTokens: 1000 } })],
        ['t', on('request', { usage: { outputTokens: 1000 }, durationMs: 10, granularity: 'turn' })],
        ['p2', on('user', {})],
        ['r', on('request', { usage: { outputTokens: 5 }, durationMs: 100 })],
        // The marker sets `durationMs` (wall clock, tool time included) and nothing else.
        ['d', on('system', { type: 'turn_duration', durationMs: 60000 })],
      ]),
    )
    expect(turns[0]!.totals).toEqual({
      events: 5,
      requests: 4,
      outputTokens: 2400,
      failedTools: 0,
      durationMs: 4010,
      tokensPerSecond: 100,
    })
    expect(turns[1]!.totals).toEqual({
      events: 3,
      requests: 1,
      outputTokens: 5,
      failedTools: 0,
      durationMs: 60000,
      tokensPerSecond: 50,
    })
    expect(turns[1]!.totals.tokensPerSecond).not.toBe((5 * 1000) / 60000)
  })

  it('leaves a turn without a paired request unrated', () => {
    const turns = projectTurns(
      synthetic([
        ['p', on('user', {})],
        ['r', on('request', { usage: { outputTokens: 10 } })],
        ['d', on('system', { type: 'turn_duration', durationMs: 60000 })],
      ]),
    )
    expect(turns[0]!.totals).toEqual({ events: 3, requests: 1, outputTokens: 10, failedTools: 0, durationMs: 60000 })
    expect(turns[0]!.totals).not.toHaveProperty('tokensPerSecond')
  })

  it('folds consecutive hooks only', () => {
    const events = synthetic([
      ['a', on('hook', { type: 'hook' })],
      ['b', on('hook', { type: 'hook' })],
      ['c', on('user', {})],
      ['d', on('hook', { type: 'hook' })],
    ]).events
    expect(foldHookRuns(events)).toEqual([
      { type: 'hooks', eventIds: ['a', 'b'], count: 2 },
      { type: 'event', eventId: 'c' },
      { type: 'hooks', eventIds: ['d'], count: 1 },
    ])
  })
})

describe('hiddenAfterCompaction', () => {
  it('hides shadowed events once their compaction is reached', () => {
    expect([...hiddenAfterCompaction(trace)]).toEqual(['a1', 't1'])
    expect([...hiddenAfterCompaction(trace, 'r2')]).toEqual([])
    expect([...hiddenAfterCompaction(trace, 'k1')]).toEqual(['a1', 't1'])
    expect(hiddenAfterCompaction(trace, 'missing').size).toBe(0)
  })
})
