import type { Trace } from '@rivus/estela-schema'
import { redact, redactText } from '@rivus/agent-kit/redact'
import { TraceIds } from '@rivus/estela-rpc'
import { describe, expect, it } from 'vite-plus/test'
import { jsonChars, RESULT_CHARS } from './bounds.ts'
import { listEvents } from './event-list.ts'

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
})
