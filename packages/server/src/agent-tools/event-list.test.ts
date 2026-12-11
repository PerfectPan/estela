import type { Trace } from '@rivus/estela-schema'
import { redact, redactText } from '@rivus/agent-kit/redact'
import { TraceIds } from '@rivus/estela-core'
import { describe, expect, it } from 'vite-plus/test'
import { jsonChars, RESULT_CHARS } from './bounds.ts'
import { listEvents } from './event-list.ts'
import { listEventsInput, parseToolInput } from './inputs.ts'

const source = (line: number) => ({ file: 'f.jsonl', offset: 0, length: 1, line })
const same = <T>(value: T): T => value
const plain = { value: same, text: (text: string) => text }

const trace: Trace = {
  schema: 'estela',
  agent: 'test',
  session: { id: 's-events' },
  capabilities: ['requests', 'usage', 'compaction', 'hooks'],
  agents: [{ id: 'main' }, { id: 'sub lane!', parentId: 'main' }],
  events: [
    { id: 'u1', seq: 0, ts: 1, kind: 'user', shadowedBy: 'cmp1', payload: { text: 'Run tests' }, source: source(1) },
    {
      id: 'bad req id!',
      seq: 1,
      ts: 2,
      kind: 'request',
      requestId: 'req-1',
      payload: {
        model: 'claude-sonnet-4-5',
        finishReason: 'tool_use',
        durationMs: 420,
        usage: { inputTokens: 100, outputTokens: 25 },
      },
      source: source(2),
    },
    {
      id: 'r1',
      seq: 2,
      ts: 3,
      kind: 'reasoning',
      requestId: 'req-1',
      payload: { text: 'thinking', redacted: true },
      source: source(3),
    },
    {
      id: 'tc1',
      seq: 3,
      ts: 4,
      kind: 'tool_call',
      requestId: 'req-1',
      payload: { callId: 'c1', name: 'Bash', args: { cmd: 'pnpm test' } },
      source: source(4),
    },
    {
      id: 'tr1',
      seq: 4,
      ts: 5,
      kind: 'tool_result',
      payload: { callId: 'c1', output: 'boom', isError: true, exitCode: 1 },
      source: source(5),
    },
    {
      id: 'a1',
      seq: 5,
      ts: 6,
      kind: 'assistant',
      requestId: 'req-1',
      payload: { text: 'Tests failed.' },
      source: source(6),
    },
    {
      id: 'h1',
      seq: 6,
      ts: 7,
      kind: 'hook',
      payload: { type: 'post_tool', name: 'lint', exitCode: 0 },
      source: source(7),
    },
    { id: 'sys1', seq: 7, ts: 8, kind: 'system', payload: { type: 'turn_duration', text: 'done' }, source: source(8) },
    {
      id: 'cmp1',
      seq: 8,
      ts: 9,
      kind: 'compaction',
      payload: { trigger: 'auto', preTokens: 900, postTokens: 300 },
      source: source(9),
    },
    {
      id: 'unk1',
      seq: 9,
      ts: 10,
      kind: 'unknown',
      agentId: 'sub lane!',
      payload: { type: 'custom_rec' },
      source: source(10),
    },
    { id: 'u2', seq: 10, ts: 11, kind: 'user', payload: { text: 'Next turn' }, source: source(11) },
  ],
  skipped: [],
}

describe('listEvents', () => {
  it('renders every event kind and filters by turn, request, lane, and kind', () => {
    const ids = new TraceIds(trace, () => true)
    const all = listEvents(trace, 't1', ids, {}, plain)
    expect(all.total).toBe(11)
    expect(all.events.map(event => [event.id, event.kind])).toEqual([
      ['u1', 'user'],
      ['@e1', 'request'],
      ['r1', 'reasoning'],
      ['tc1', 'tool_call'],
      ['tr1', 'tool_result'],
      ['a1', 'assistant'],
      ['h1', 'hook'],
      ['sys1', 'system'],
      ['cmp1', 'compaction'],
      ['unk1', 'unknown'],
      ['u2', 'user'],
    ])
    expect(all.events[0]).toMatchObject({ turn: 0, shadowedBy: 'cmp1', text: 'Run tests' })
    expect(all.events[1]).toMatchObject({
      model: 'claude-sonnet-4-5',
      finishReason: 'tool_use',
      inputTokens: 100,
      outputTokens: 25,
      durationMs: 420,
    })
    expect(all.events[2]).toMatchObject({ text: 'thinking', redacted: true })
    expect(all.events[3]).toMatchObject({ name: 'Bash', callId: 'c1' })
    expect(all.events[4]).toMatchObject({ name: 'Bash', callId: 'c1', isError: true, exitCode: 1 })
    expect(all.events[6]).toMatchObject({ subtype: 'post_tool', name: 'lint', exitCode: 0 })
    expect(all.events[7]).toMatchObject({ subtype: 'turn_duration', text: 'done' })
    expect(all.events[8]).toMatchObject({ trigger: 'auto', preTokens: 900, postTokens: 300 })
    expect(all.events[9]).toMatchObject({ lane: '@l1', subtype: 'custom_rec' })

    // Filter by request accepts the `@e<n>` alias and returns the request and its member events in order.
    const byRequest = listEvents(trace, 't1', ids, { request: '@e1' }, plain)
    expect(byRequest.events.map(event => event.id)).toEqual(['@e1', 'r1', 'tc1', 'a1'])

    // Filter by turn, lane alias, and kind.
    expect(listEvents(trace, 't1', ids, { turn: 1 }, plain).events.map(event => event.id)).toEqual(['u2'])
    expect(listEvents(trace, 't1', ids, { lane: '@l1' }, plain).events.map(event => event.id)).toEqual(['unk1'])
    expect(listEvents(trace, 't1', ids, { turn: 0, kind: 'tool_result' }, plain).events.map(event => event.id)).toEqual(
      ['tr1'],
    )
  })

  it('rejects unknown lane, unknown request event, and non-request event ids', () => {
    const ids = new TraceIds(trace, () => true)
    expect(() => listEvents(trace, 't1', ids, { lane: 'missing' }, plain)).toThrow('no lane missing in t1')
    expect(() => listEvents(trace, 't1', ids, { request: 'missing' }, plain)).toThrow('no event missing in t1')
    expect(() => listEvents(trace, 't1', ids, { request: 'u1' }, plain)).toThrow(
      'event u1 is not a request in t1; estela_list_requests lists the requests',
    )
  })

  it('redacts before clipping and paginates within RESULT_CHARS', () => {
    const home = '/u/me'
    const redaction = {
      value: <T>(value: T): T => redact(value, { home }),
      text: (text: string): string => redactText(text, { home }),
    }
    const big: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-big' },
      capabilities: [],
      agents: [{ id: 'main' }],
      events: Array.from({ length: 180 }, (_, index) => ({
        id: `e${index}`,
        seq: index,
        ts: index + 1,
        kind: 'assistant' as const,
        payload: { text: `${'a'.repeat(295)}${home}/secret/file-${index}.ts` },
        source: source(index + 1),
      })),
      skipped: [],
    }
    const ids = new TraceIds(big, id => redaction.text(id) === id)
    const page1 = listEvents(big, 't1', ids, { limit: 200 }, redaction)
    const serialized = JSON.stringify(page1)
    expect(serialized).not.toContain(home)
    expect(page1.events[0]!.truncated).toEqual([['text']])
    expect(jsonChars(page1)).toBeLessThanOrEqual(RESULT_CHARS)
    expect(page1.nextOffset).toBe(page1.events.length)
  })

  it('paginates a request with >20 member events across pages without skips or duplicates', () => {
    const members: Trace['events'] = [
      { id: 'u0', seq: 0, ts: 1, kind: 'user', payload: { text: 'big req' }, source: source(1) },
      { id: 'req-big', seq: 1, ts: 2, kind: 'request', requestId: 'r-big', payload: {}, source: source(2) },
      ...Array.from({ length: 25 }, (_, index) => ({
        id: `m-${index}`,
        seq: index + 2,
        ts: index + 3,
        kind: 'assistant' as const,
        requestId: 'r-big',
        payload: { text: `part ${index}` },
        source: source(index + 3),
      })),
    ]
    const bigReq: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-members' },
      capabilities: ['requests'],
      agents: [{ id: 'main' }],
      events: members,
      skipped: [],
    }
    const ids = new TraceIds(bigReq, () => true)
    const collected: string[] = []
    let next: number | undefined = 0
    while (next !== undefined) {
      const page = listEvents(bigReq, 't1', ids, { request: 'req-big', offset: next, limit: 10 }, plain)
      expect(page.total).toBe(26)
      collected.push(...page.events.map(event => event.id))
      next = page.nextOffset
    }
    expect(collected).toEqual(['req-big', ...Array.from({ length: 25 }, (_, index) => `m-${index}`)])
  })

  it('paginates past offset 100000 so the tail of a long trace stays reachable', () => {
    const count = 100_201
    const longTrace: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-long' },
      capabilities: [],
      agents: [{ id: 'main' }],
      events: Array.from({ length: count }, (_, index) => ({
        id: `e${index}`,
        seq: index,
        ts: index + 1,
        kind: 'unknown' as const,
        payload: { type: 'tick' },
        source: source(index + 1),
      })),
      skipped: [],
    }
    const ids = new TraceIds(longTrace, () => true)
    const first = listEvents(
      longTrace,
      't1',
      ids,
      parseToolInput('estela_list_events', listEventsInput, { offset: 100_000, limit: 200 }),
      plain,
    )
    expect(first.total).toBe(count)
    expect(first.events).toHaveLength(200)
    expect(first.nextOffset).toBe(100_200)

    const tail = listEvents(
      longTrace,
      't1',
      ids,
      parseToolInput('estela_list_events', listEventsInput, { offset: first.nextOffset, limit: 200 }),
      plain,
    )
    expect(tail.events.map(event => event.id)).toEqual(['e100200'])
    expect(tail.nextOffset).toBeUndefined()
  })

  it('uses per-position turns and request metadata, and last-wins request lookup on duplicate event ids', () => {
    const dupTrace: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-dup' },
      capabilities: ['requests', 'usage'],
      agents: [{ id: 'main' }, { id: 'sub', parentId: 'main' }],
      events: [
        { id: 'u0', seq: 0, ts: 1, kind: 'user', payload: { text: 'Turn 0' }, source: source(1) },
        {
          id: 'dup',
          seq: 1,
          ts: 2,
          kind: 'request',
          requestId: 'req-a',
          payload: { model: 'model-a', usage: { inputTokens: 10, outputTokens: 2 } },
          source: source(2),
        },
        { id: 'a1', seq: 2, ts: 3, kind: 'assistant', requestId: 'req-a', payload: { text: 'A' }, source: source(3) },
        { id: 'u1', seq: 3, ts: 4, kind: 'user', payload: { text: 'Turn 1' }, source: source(4) },
        {
          id: 'dup',
          seq: 4,
          ts: 5,
          kind: 'request',
          agentId: 'sub',
          requestId: 'req-b',
          payload: { model: 'model-b', usage: { inputTokens: 50, outputTokens: 5 } },
          source: source(5),
        },
        {
          id: 'a2',
          seq: 5,
          ts: 6,
          kind: 'assistant',
          agentId: 'sub',
          requestId: 'req-b',
          payload: { text: 'B' },
          source: source(6),
        },
        {
          id: 'shadowed',
          seq: 6,
          ts: 7,
          kind: 'request',
          requestId: 'req-c',
          payload: { model: 'model-c' },
          source: source(7),
        },
        { id: 'shadowed', seq: 7, ts: 8, kind: 'assistant', payload: { text: 'not a request' }, source: source(8) },
      ],
      skipped: [],
    }
    const ids = new TraceIds(dupTrace, () => true)
    const all = listEvents(dupTrace, 't1', ids, {}, plain)
    expect(all.events[1]).toMatchObject({ id: 'dup', turn: 0, lane: 'main', model: 'model-a', inputTokens: 10 })
    expect(all.events[4]).toMatchObject({ id: 'dup', turn: 1, lane: 'sub', model: 'model-b', inputTokens: 50 })

    // Turn 0 filter matches only the first `dup` and its turn-0 siblings.
    expect(listEvents(dupTrace, 't1', ids, { turn: 0 }, plain).events.map(event => event.seq)).toEqual([0, 1, 2])
    // Last-wins request lookup for `dup` selects seq 4 (`req-b`) and its member `a2`, never seq 1 (`req-a`).
    expect(listEvents(dupTrace, 't1', ids, { request: 'dup' }, plain).events.map(event => event.seq)).toEqual([4, 5])
    // `shadowed` names the later assistant event, not the earlier request event.
    expect(() => listEvents(dupTrace, 't1', ids, { request: 'shadowed' }, plain)).toThrow(
      'event shadowed is not a request in t1; estela_list_requests lists the requests',
    )
  })
})
