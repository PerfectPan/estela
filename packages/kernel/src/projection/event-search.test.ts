import type { TraceEvent } from '@rivus/estela-schema'
import { describe, expect, it } from 'vite-plus/test'
import { eventMatcher } from './event-search.ts'

const base = { id: 'e', seq: 0, ts: 1, source: { file: '0', offset: 0, length: 1, line: 1 } }

describe('eventMatcher', () => {
  it('matches literal substrings without changing the case or UTF-16 offsets of the original', () => {
    const literal = '💫Über修复[.*](a|b)?^$+{1}\\'
    const text = 'İ😀 ' + literal + ' end'
    const matcher = eventMatcher(literal.toUpperCase())!
    expect(matcher.find({ ...base, kind: 'assistant', payload: { text } })).toBe(text)
    expect(matcher.pattern.exec(text)).toMatchObject({ 0: literal, index: 4 })
    expect(eventMatcher('.*')!.find({ ...base, kind: 'user', payload: { text: 'anything' } })).toBeUndefined()
    expect(eventMatcher(' \t ')).toBeUndefined()
    expect(eventMatcher('')).toBeUndefined()
  })

  it('finds recorded fields across event kinds, including the summary message rather than its reference', () => {
    const records: TraceEvent[] = [
      { ...base, kind: 'user', payload: { text: 'prompt item' } },
      { ...base, kind: 'assistant', payload: { text: 'reply item' } },
      { ...base, kind: 'reasoning', payload: { text: 'reasoning item', redacted: false } },
      { ...base, kind: 'tool_call', payload: { name: 'GetItem', callId: 'a' } },
      { ...base, kind: 'tool_call', payload: { name: 'tool', callId: 'b', title: 'item title' } },
      { ...base, kind: 'tool_result', payload: { callId: 'a', output: 'item output' } },
      { ...base, kind: 'system', payload: { systemPrompt: 'system item' } },
      { ...base, kind: 'system', payload: { tools: [{ name: 'ReadItem' }] } },
      { ...base, kind: 'system', payload: { text: 'notice item' } },
      { ...base, kind: 'request', payload: { model: 'model-item' } },
      { ...base, kind: 'request', payload: { finishReason: 'item-stop' } },
      { ...base, kind: 'hook', payload: { type: 'hook', name: 'item-hook' } },
      { ...base, kind: 'unknown', payload: { type: 'item-type' } },
      { ...base, kind: 'user', payload: { compactSummary: true, text: 'Item summary' } },
      { ...base, kind: 'compaction', payload: { trigger: 'manual', summaryEventId: 'item-id' } },
    ]
    expect(records.map(eventMatcher('item')!.find)).toEqual([
      'prompt item',
      'reply item',
      'reasoning item',
      'GetItem',
      'item title',
      'item output',
      'system item',
      'ReadItem',
      'notice item',
      'model-item',
      'item-stop',
      'item-hook',
      'item-type',
      'Item summary',
      undefined,
    ])
    expect(eventMatcher('manual')!.find(records.at(-1)!)).toBe('manual')
  })

  it('walks nested argument and output values without matching across fields or JSON escapes', () => {
    const args = { argv: ['read', 'a\\b"c'], options: { 修复: true, limit: 17 }, missing: null }
    const call: TraceEvent = { ...base, kind: 'tool_call', payload: { callId: 'c', name: 'run', args } }
    const result: TraceEvent = { ...base, kind: 'tool_result', payload: { callId: 'c', output: [null, args] } }
    for (const event of [call, result]) {
      for (const text of ['a\\b"c', '修复', 'true', '17']) {
        expect(eventMatcher(text)!.find(event)).toBe(text)
      }
      expect(eventMatcher('a\\\\b')!.find(event)).toBeUndefined()
      expect(eventMatcher('read a')!.find(event)).toBeUndefined()
    }
  })

  it('excludes hidden reasoning, originals, ids, source paths and view metadata', () => {
    const privateData = { ...base, id: 'secret', source: { ...base.source, file: 'secret' }, original: 'secret' }
    const records: TraceEvent[] = [
      { ...privateData, kind: 'reasoning', payload: { redacted: true, text: 'secret' } },
      { ...privateData, kind: 'tool_result', payload: { callId: 'secret', $truncated: [['output', 'secret']] } },
      { ...privateData, kind: 'user', payload: { image: true } },
      { ...privateData, kind: 'system', payload: { systemPromptSameAs: 'secret', toolsSameAs: 'secret' } },
    ]
    expect(records.every(event => eventMatcher('secret')!.find(event) === undefined)).toBe(true)
  })
})
