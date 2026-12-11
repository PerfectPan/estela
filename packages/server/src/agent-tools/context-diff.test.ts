import type { Trace } from '@rivus/estela-schema'
import { redact, redactText } from '@rivus/agent-kit/redact'
import { diffContext } from '@rivus/estela-kernel'
import { TraceIds } from '@rivus/estela-core'
import { describe, expect, it } from 'vite-plus/test'
import { FIELD_CHARS, jsonChars, RESULT_CHARS } from './bounds.ts'
import { diffContextResult } from './context-diff.ts'

const source = (line: number) => ({ file: 'f.jsonl', offset: 0, length: 1, line })
const same = <T>(value: T): T => value
const plain = { value: same, text: (text: string) => text }

const trace: Trace = {
  schema: 'estela',
  agent: 'test',
  session: { id: 's-diff' },
  capabilities: ['requests', 'usage', 'compaction', 'systemPrompt', 'toolSchemas'],
  agents: [{ id: 'main' }, { id: 'sub lane!', parentId: 'main' }],
  events: [
    {
      id: 'snap1',
      seq: 0,
      ts: 1,
      kind: 'system',
      payload: { type: 'prompt_snapshot', systemPrompt: 'v1', tools: [{ name: 'Read' }, { name: 'Bash' }] },
      source: source(1),
    },
    { id: 'u1', seq: 1, ts: 2, kind: 'user', shadowedBy: 'cmp1', payload: { text: 'First' }, source: source(2) },
    {
      id: 'req1',
      seq: 2,
      ts: 3,
      kind: 'request',
      requestId: 'r1',
      payload: { usage: { inputTokens: 500 } },
      source: source(3),
    },
    {
      id: 'a1',
      seq: 3,
      ts: 4,
      kind: 'assistant',
      requestId: 'r1',
      shadowedBy: 'cmp1',
      payload: { text: 'Done' },
      source: source(4),
    },
    {
      id: 'cmp1',
      seq: 4,
      ts: 5,
      kind: 'compaction',
      payload: { trigger: 'auto', preTokens: 500, postTokens: 120 },
      source: source(5),
    },
    { id: 'sum1', seq: 5, ts: 6, kind: 'user', payload: { text: 'Summary', compactSummary: true }, source: source(6) },
    {
      id: 'snap2',
      seq: 6,
      ts: 7,
      kind: 'system',
      payload: { type: 'prompt_snapshot', systemPrompt: 'v2', tools: [{ name: 'Read' }, { name: 'Write' }] },
      source: source(7),
    },
    { id: 'u2', seq: 7, ts: 8, kind: 'user', payload: { text: 'Second' }, source: source(8) },
    {
      id: 'req2',
      seq: 8,
      ts: 9,
      kind: 'request',
      requestId: 'r2',
      payload: { usage: { inputTokens: 320 } },
      source: source(9),
    },
    { id: 'sub1', seq: 9, ts: 10, kind: 'user', agentId: 'sub lane!', payload: { text: 'Sub' }, source: source(10) },
  ],
  skipped: [],
}

describe('diffContextResult', () => {
  it('compares two events in either order across compaction, prompt/tool changes, and tokens', () => {
    const ids = new TraceIds(trace, () => true)
    const forward = diffContextResult('t1', diffContext(trace, 'req1', 'req2'), ids, plain, {
      before: 'req1',
      after: 'req2',
    })
    const reversed = diffContextResult('t1', diffContext(trace, 'req2', 'req1'), ids, plain, {
      before: 'req2',
      after: 'req1',
    })
    expect(reversed).toEqual(forward)
    expect(forward).toMatchObject({
      traceId: 't1',
      lane: 'main',
      beforeId: 'req1',
      afterId: 'req2',
      compactionIds: ['cmp1'],
      compactionCount: 1,
      system: { change: 'changed' },
      tools: { change: 'changed', added: ['Write'], addedCount: 1, removed: ['Bash'], removedCount: 1 },
      inputTokens: { before: 500, after: 320, delta: -180 },
    })
    expect(forward.entered).toContain('u2')
    expect(forward.left).toContain('u1')
    expect(forward.compacted).toEqual(['u1', 'a1'])
    expect(forward.compactedCount).toBe(2)
    expect(forward.slots.find(slot => slot.name === 'currentTurn')).toMatchObject({
      change: 'compared',
      added: ['u2'],
      addedCount: 1,
      removed: ['u1'],
      removedCount: 1,
      unchangedCount: 0,
    })
  })

  it('rejects events on different lanes using safe lane aliases', () => {
    const ids = new TraceIds(trace, () => true)
    expect(() =>
      diffContextResult('t1', diffContext(trace, 'req1', 'sub1'), ids, plain, { before: 'req1', after: 'sub1' }),
    ).toThrow('events req1 and sub1 are on different lanes (main and @l1)')
  })

  it('bounds large id and tool lists and redacts plus clips tool names under RESULT_CHARS', () => {
    const home = '/u/me'
    const redaction = {
      value: <T>(value: T): T => redact(value, { home }),
      text: (text: string): string => redactText(text, { home }),
    }
    const events: Trace['events'] = [
      {
        id: 'snap-start',
        seq: 0,
        ts: 1,
        kind: 'system',
        payload: {
          type: 'prompt_snapshot',
          tools: [{ name: 'Read' }, { name: `${home}/old-tool-${'q'.repeat(150)}` }],
        },
        source: source(1),
      },
      { id: 'u0', seq: 1, ts: 2, kind: 'user', payload: { text: 'start' }, source: source(2) },
      { id: 'req0', seq: 2, ts: 3, kind: 'request', requestId: 'r0', payload: {}, source: source(3) },
    ]
    for (let index = 0; index < 400; index += 1) {
      events.push({
        id: `m-${index}-${'x'.repeat(60)}`,
        seq: index + 3,
        ts: index + 4,
        kind: 'assistant',
        payload: { text: 'ok' },
        source: source(index + 4),
      })
    }
    events.push({
      id: 'snap-end',
      seq: 403,
      ts: 404,
      kind: 'system',
      payload: {
        type: 'prompt_snapshot',
        tools: [
          { name: 'Read' },
          ...Array.from({ length: 120 }, (_, index) => ({
            name: index === 119 ? `${home}/new-tool-${'z'.repeat(150)}` : `${home}/tool-${index}`,
          })),
        ],
      },
      source: source(404),
    })
    events.push({
      id: 'req-end',
      seq: 404,
      ts: 405,
      kind: 'request',
      requestId: 'r-end',
      payload: {},
      source: source(405),
    })
    const big: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-big-diff' },
      capabilities: ['requests', 'toolSchemas'],
      agents: [{ id: 'main' }],
      events,
      skipped: [],
    }
    const ids = new TraceIds(big, id => redaction.text(id) === id)
    const result = diffContextResult('t1', diffContext(big, 'req0', 'req-end'), ids, redaction, {
      before: 'req0',
      after: 'req-end',
    })
    const text = JSON.stringify(result)
    expect(text).not.toContain(home)
    expect(jsonChars(result)).toBeLessThanOrEqual(RESULT_CHARS)
    expect(result.enteredCount).toBeGreaterThan(100)
    expect(result.entered.length).toBeLessThanOrEqual(100)
    expect(result.truncated).toContainEqual(['entered'])
    expect(result.tools.change).toBe('changed')
    if (result.tools.change === 'changed') {
      expect(result.tools.addedCount).toBe(120)
      expect(result.tools.removedCount).toBe(1)
      expect(result.tools.added!.length).toBeLessThan(120)
      expect(result.tools.added!.at(-1)).toMatch(/^~\/new-tool-z+$/)
      expect(result.tools.added!.at(-1)!.length).toBe(FIELD_CHARS)
      expect(result.tools.removed).toEqual([`~/old-tool-${'q'.repeat(FIELD_CHARS - '~/old-tool-'.length)}`])
      expect(result.truncated).toContainEqual(['tools', 'added'])
      expect(result.truncated).toContainEqual(['tools', 'added', result.tools.added!.length - 1])
      expect(result.truncated).toContainEqual(['tools', 'removed', 0])
    }
  })
})
