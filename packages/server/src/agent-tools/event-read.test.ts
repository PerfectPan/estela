import type { ContextSlot, ContextSlotName, ReconstructResult, Trace, TraceEvent } from '@rivus/estela-schema'
import { describe, expect, expectTypeOf, it } from 'vite-plus/test'
import { type CutPath, jsonChars, RESULT_CHARS } from './bounds.ts'
import { eventResult, type EventResult, surfaceResult, type SurfaceResult } from './event-read.ts'
import type { EventDetail } from '@rivus/estela-core'
import { TraceIds } from '@rivus/estela-core'

function userEvent(id: string, text: string, seq = 0): TraceEvent {
  return {
    id,
    seq,
    ts: 1,
    kind: 'user',
    payload: { text },
    source: { file: '/h/log.jsonl', offset: 0, length: 1, line: 1 },
  }
}

function traceOf(events: TraceEvent[]): Trace {
  return { schema: 'estela', agent: 'test', session: { id: 's' }, capabilities: [], agents: [], events, skipped: [] }
}

const same = <T>(value: T): T => value
const homeToTilde = <T>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll('/h', '~'))
const plain = { value: same, text: (text: string) => text }
const tilde = {
  value: homeToTilde,
  text: (text: string) => text.replaceAll('/h', '~'),
}

describe('eventResult', () => {
  it('redacts before cutting and lists the cut paths', () => {
    const event = userEvent('u1', `/h/a ${'x'.repeat(400)}`)
    const result = eventResult('t', event, 'main', { maxChars: 256, original: false }, tilde)
    expect(result.event.payload).toEqual({ text: `~/a ${'x'.repeat(252)}` })
    expect(result.event.truncated).toEqual([['payload', 'text']])
    expect(result.event.source).toEqual({ file: '~/log.jsonl', line: 1 })
  })

  it('lowers the cap, then leaves out the original, to stay under the size bound', () => {
    const many = Array.from({ length: 400 }, () => 'z'.repeat(300))
    const event: TraceEvent = { ...userEvent('u1', 'short'), original: { many } }
    const result = eventResult('t', event, 'main', { maxChars: 20_000, original: true }, plain)
    expect(result.maxChars).toBe(256)
    expect(result.event.omitted).toEqual(['original'])
    expect(result.event.payload).toEqual({ text: 'short' })
    expect(jsonChars(result)).toBeLessThanOrEqual(RESULT_CHARS)
  })

  it('leaves out only the parts it holds', () => {
    const many = Array.from({ length: 400 }, () => 'z'.repeat(300))
    const event: TraceEvent = { ...userEvent('u1', 'short'), kind: 'user', payload: { text: 'short', many } }
    const result = eventResult('t', event, 'main', { maxChars: 2000, original: false }, plain)
    expect(result.event.omitted).toEqual(['payload'])
    expect(jsonChars(result)).toBeLessThanOrEqual(RESULT_CHARS)
  })

  it('cuts an id reference like any other string, so one event stays within the size bound', () => {
    // A dangling parent id far over the bound: nothing else in the event is long enough to matter.
    const event: TraceEvent = { ...userEvent('u1', 'short'), parentId: 'p'.repeat(40_001), shadowedBy: 's'.repeat(300) }
    const result = eventResult('t', event, 'main', { maxChars: 256, original: false }, plain)
    expect(jsonChars(result)).toBeLessThanOrEqual(RESULT_CHARS)
    // The payload was kept, and the references were cut and said so, instead of the whole event growing past the bound.
    expect(result).toMatchObject({ maxChars: 256, event: { payload: { text: 'short' } } })
    expect(result.event.parentId).toBe('p'.repeat(256))
    expect(result.event.shadowedBy).toBe('s'.repeat(256))
    expect(result.event.truncated).toEqual([['parentId'], ['shadowedBy']])
    expect(result.event.omitted).toBeUndefined()
  })

  it('lists a log file cut to its bound or the cap, like any other cut string', () => {
    const event: TraceEvent = {
      ...userEvent('u1', 'short'),
      source: { file: 'f'.repeat(400), offset: 0, length: 1, line: 1 },
    }
    const whole = eventResult('t', event, 'main', { maxChars: 2000, original: false }, plain)
    expect(whole.event.source.file).toBe('f'.repeat(300))
    expect(whole.event.truncated).toEqual([['source', 'file']])
    const capped = eventResult('t', event, 'main', { maxChars: 256, original: false }, plain)
    expect(capped.event.source.file).toBe('f'.repeat(256))
    expect(capped.event.truncated).toEqual([['source', 'file']])
  })

  it('lists why an original could not be read when that is cut, as it lists the other strings', () => {
    const event: EventDetail = { ...userEvent('u1', 'short'), originalUnavailable: 'w'.repeat(400) }
    const result = eventResult('t', event, 'main', { maxChars: 256, original: true }, plain)
    expect(result.event.originalUnavailable).toBe('w'.repeat(256))
    expect(result.event.truncated).toEqual([['originalUnavailable']])
    // Not asked for: the reason is not returned at all.
    expect(eventResult('t', event, 'main', { maxChars: 256, original: false }, plain).event).not.toHaveProperty(
      'originalUnavailable',
    )
  })

  it('lists a request id cut to its own bound, like any other cut string', () => {
    const event: TraceEvent = { ...userEvent('u1', 'short'), requestId: 'r'.repeat(300) }
    const result = eventResult('t', event, 'main', { maxChars: 2000, original: false }, plain)
    expect(result.event.requestId).toBe('r'.repeat(128))
    expect(result.event.truncated).toEqual([['requestId']])
  })

  it('keeps every key of the original record, `__proto__` as a key among them', () => {
    const original = JSON.parse('{"__proto__": "plain text", "other": "kept"}')
    const event: TraceEvent = { ...userEvent('u1', 'short'), original }
    for (const maxChars of [2000, 256]) {
      const shown = eventResult('t', event, 'main', { maxChars, original: true }, plain).event.original
      // Serialized, an own key is told from one that merely set the prototype.
      expect(JSON.stringify(shown)).toBe('{"__proto__":"plain text","other":"kept"}')
    }
  })
})

describe('surfaceResult', () => {
  it('keeps the last ids of each list, with counts', () => {
    const events = Array.from({ length: 150 }, (_, index) => userEvent(`e${index}`, '', index))
    const visibleIds = events.map(event => event.id)
    const surface: ReconstructResult = {
      eventId: 'e149',
      visibleIds,
      unavailable: [],
      completeness: 'full',
      slots: [{ name: 'messages', status: 'present', eventIds: visibleIds }],
      tokens: [],
      removedIds: [],
    }
    const trace = traceOf(events)
    const result = surfaceResult('t', surface, new TraceIds(trace, () => true), plain)
    expect(result.visibleIds).toEqual(visibleIds.slice(50))
    expect(result.visibleCount).toBe(150)
    expect(result.slots[0]).toMatchObject({ eventCount: 150 })
    expect(result.truncated).toEqual([['slots', 0, 'eventIds'], ['visibleIds']])
  })

  it('throws for a surface `reconstruct` could not build, rather than show it as a result', () => {
    const trace = traceOf([userEvent('e0', '')])
    // What `reconstruct` returns for an event the trace does not hold; the tool resolves the event before that.
    const surface: ReconstructResult = {
      eventId: 'gone',
      visibleIds: [],
      unavailable: ['event'],
      completeness: 'unavailable',
    }
    expect(() => surfaceResult('t', surface, new TraceIds(trace, () => true), plain)).toThrow('no event gone in t')
  })

  it('types `completeness`, slot names/statuses, and every `truncated` list as the tools return them', () => {
    expectTypeOf<SurfaceResult['completeness']>().toEqualTypeOf<'full' | 'partial'>()
    expectTypeOf<SurfaceResult['slots'][number]['name']>().toEqualTypeOf<ContextSlotName>()
    expectTypeOf<SurfaceResult['slots'][number]['status']>().toEqualTypeOf<ContextSlot['status']>()
    expectTypeOf<SurfaceResult['truncated']>().toEqualTypeOf<CutPath[] | undefined>()
    expectTypeOf<EventResult['event']['truncated']>().toEqualTypeOf<CutPath[] | undefined>()
  })
})
