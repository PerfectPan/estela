import type { EventOf, TraceEvent } from '@rivus/estela-schema'
import { describe, expect, it } from 'vite-plus/test'
import { pairToolResults } from './tool-results.ts'

const source = { file: '0', offset: 0, length: 1, line: 1 }

function call(id: string, agentId?: string, callId = 'shared'): EventOf<'tool_call'> {
  return { id, agentId, seq: 0, ts: 2, source, kind: 'tool_call', payload: { name: 'Read', callId } }
}

function result(id: string, agentId?: string, callId = 'shared'): EventOf<'tool_result'> {
  return { id, agentId, seq: 0, ts: 1, source, kind: 'tool_result', payload: { callId } }
}

function pairs(...events: TraceEvent[]) {
  const { byCall, unpaired } = pairToolResults({
    schema: 'estela',
    agent: 'demo',
    agents: [{ id: 'root' }],
    session: { id: 's' },
    capabilities: [],
    skipped: [],
    events: events.map((event, seq) => ({ ...event, seq })),
  })
  return {
    matched: [...byCall].map(([start, end]) => [start.id, end.id]),
    unmatched: unpaired.map(event => event.id),
  }
}

describe('pairToolResults', () => {
  it('uses log order and lane, accepts sequential reuse, and leaves extra and explicit orphans alone', () => {
    const orphan = result('orphan')
    orphan.payload.orphan = true
    expect(
      pairs(
        result('early'),
        call('a'),
        call('b', 'sub'),
        result('b1', 'sub'),
        orphan,
        result('a1', 'root'),
        result('extra'),
        call('c', 'root'),
        result('c1'),
      ),
    ).toEqual({
      matched: [
        ['b', 'b1'],
        ['a', 'a1'],
        ['c', 'c1'],
      ],
      unmatched: ['early', 'orphan', 'extra'],
    })
  })

  it('never guesses between overlapping calls or matching prefixes of shortened ids', () => {
    const shortCall = call('short')
    shortCall.payload.$truncated = [['callId']]
    const shortResult = result('short-result')
    shortResult.payload.$truncated = [['callId']]
    expect(
      pairs(
        call('a'),
        call('b'),
        result('one'),
        result('two'),
        shortCall,
        result('prefix'),
        call('c'),
        shortResult,
        result('complete'),
        call('empty', 'root', ''),
        result('blank', 'root', ''),
      ),
    ).toEqual({
      matched: [['c', 'complete']],
      unmatched: ['one', 'two', 'prefix', 'short-result', 'blank'],
    })
  })
})
