import type { HomeRedaction } from '@rivus/estela-server'
import { homeRedaction } from '@rivus/estela-server'
import { describe, expect, it } from 'vite-plus/test'
import { writeJson, type JsonTarget } from './write-json.ts'

/** Where the pieces land: one entry per write, in order. */
class RecordingTarget implements JsonTarget {
  readonly writes: string[] = []

  async writeFile(text: string): Promise<void> {
    this.writes.push(text)
  }

  get text(): string {
    return this.writes.join('')
  }
}

/** The one-shot text the piecewise writer must match. */
function oneShot(value: unknown, redaction: HomeRedaction | undefined): string {
  return JSON.stringify(redaction === undefined ? value : redaction.value(value), null, 2)
}

/** The element at `index`, which the request is built to have. */
function at<T>(items: T[], index: number): T {
  const item = items[index]
  if (item === undefined) {
    throw new Error(`no element ${index}`)
  }
  return item
}

const HOME = '/u/me'
const REDACTIONS: readonly (readonly [string, HomeRedaction | undefined])[] = [
  ['redacted', homeRedaction(HOME)],
  ['as recorded', undefined],
]

/**
 * An OTLP-like request with more than one of everything: two resource spans, scope spans with many spans, one span,
 * and none, attributes of every value shape, texts that need escaping or are not Latin-1, and leaves that
 * `JSON.stringify` leaves out. With the redaction, several keys of one object redact to the same text, in the
 * object's own tally: `/u/me`, `~me`, and `u/me` each become `~`, `/U/ME/` becomes `~/`, and two
 * token-shaped keys both become `[redacted]`.
 */
function request(): Record<string, unknown> {
  const span = (index: number): Record<string, unknown> => ({
    traceId: '0af7651916cd43dd8448eb211c80319c',
    spanId: `b7ad6b716920333${index}`,
    name: `execute_tool Read ${index}`,
    kind: 3,
    startTimeUnixNano: '1544712660000000000',
    endTimeUnixNano: '1544712661000000000',
    attributes: [
      { key: 'gen_ai.operation.name', value: { stringValue: 'execute_tool' } },
      { key: 'gen_ai.tool.call.arguments', value: { stringValue: '{"path":"/u/me/notes.txt"}' } },
      { key: 'gen_ai.response.finish_reasons', value: { arrayValue: { values: [{ stringValue: 'stop' }, {}] } } },
      { key: 'gen_ai.conversation.compacted', value: { boolValue: true } },
      { key: 'gen_ai.usage.input_tokens', value: { intValue: '0' } },
      { key: 'number', value: { stringValue: 'x' } },
    ],
    status: { code: 2, message: 'Exit code: 1\nstderr: "quoted" \t\\ \u0001 \u007f é 汉字 😀 \ud800' },
    ...(index % 2 === 0 ? { parentSpanId: 'b7ad6b7169203331' } : {}),
  })
  return {
    resourceSpans: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'estela' } }] },
        scopeSpans: [
          { scope: { name: 'estela' }, spans: [span(1), span(2), span(3)] },
          { scope: { name: 'estela' }, spans: [] },
          { scope: { name: 'other' }, spans: [span(4)] },
        ],
      },
      {
        resource: { attributes: [] },
        scopeSpans: [
          {
            scope: { name: 'estela' },
            spans: [
              {
                ...span(5),
                attributes: [
                  { key: '/u/me', value: { stringValue: 'home key' } },
                  { key: '~me', value: { stringValue: 'tilde key' } },
                  { key: 'u/me', value: { stringValue: 'slash-less key' } },
                  { key: '/U/ME/', value: { stringValue: 'case and slash' } },
                  { key: 'sk-aaaaaaaaaaaaaaaa/x.ts', value: { intValue: '1' } },
                  { key: 'sk-bbbbbbbbbbbbbbbb/x.ts', value: { intValue: '2' } },
                  { key: 'nested', value: { kvlistValue: { values: [{ key: '/u/me', value: {} }] } } },
                  { key: 'empty object', value: {} },
                  { key: 'empty array', value: { arrayValue: { values: [] } } },
                  { key: 'nothing', value: { stringValue: 'kept' } },
                  { key: 'undefined', value: undefined },
                  { key: 'function', value: () => 'left out' },
                  { key: 'null', value: null },
                  {
                    key: 'numbers',
                    value: { arrayValue: { values: [{ stringValue: `${-0} ${1e21} ${0.1 + 0.2}` }] } },
                  },
                  { key: 'date', value: new Date(0) },
                  { key: 'map', value: new Map([['a', '/u/me']]) },
                ],
              },
            ],
          },
        ],
      },
      { resource: { attributes: [] }, scopeSpans: [] },
    ],
    extra: 'top level text',
    tokens: ['sk-aaaaaaaaaaaaaaaa', 'ghp_bbbbbbbbbbbbbbbb', 'password=hunter2', 'task-sk-cccccccc'],
  }
}

/** Keys that all redact to `~` next to an undefined-valued one: the `#2` tally counts the property that is left out. */
function collidingKeys(): Record<string, unknown> {
  return {
    '/u/me': undefined,
    '~me': 'second',
    'u/me': 'third',
    inner: { '/u/me': 'first', '~me': 'second', other: { '~me': 'only here' } },
    list: [{ '/u/me': 'a' }, { '~me': 'b', '/u/me': 'c' }],
  }
}

describe('writeJson', () => {
  for (const [mode, redaction] of REDACTIONS) {
    it(`writes the text of one JSON.stringify, ${mode}`, async () => {
      const value = request()
      const target = new RecordingTarget()
      await writeJson(target, value, { redaction })
      expect(target.text).toBe(oneShot(value, redaction))
    })

    it(`tells apart the keys of one object that redact to one text, ${mode}`, async () => {
      const value = collidingKeys()
      const target = new RecordingTarget()
      await writeJson(target, value, { redaction })
      expect(target.text).toBe(oneShot(value, redaction))
      if (redaction !== undefined) {
        expect(JSON.parse(target.text)).toEqual({
          '~#2': 'second',
          '~#3': 'third',
          inner: { '~': 'first', '~#2': 'second', other: { '~': 'only here' } },
          list: [{ '~': 'a' }, { '~': 'b', '~#2': 'c' }],
        })
      }
    })
  }

  it('redacts the texts of a request as the whole-value redaction does', async () => {
    const value = request()
    const target = new RecordingTarget()
    await writeJson(target, value, { redaction: homeRedaction(HOME) })
    const text = target.text
    expect(text).not.toContain('/u/me')
    expect(text).not.toContain('sk-aaaaaaaaaaaaaaaa')
    expect(text).not.toContain('hunter2')
    type Attribute = { key: string; value: { stringValue?: string } }
    const parsed = JSON.parse(text) as {
      resourceSpans: { scopeSpans: { spans: { attributes: Attribute[] }[] }[] }[]
      tokens: string[]
    }
    const attributes = at(at(at(parsed.resourceSpans, 1).scopeSpans, 0).spans, 0).attributes
    expect(attributes.map(attribute => attribute.key)).toEqual([
      '~',
      '~',
      '~',
      '~/',
      '[redacted]/x.ts',
      '[redacted]/x.ts',
      'nested',
      'empty object',
      'empty array',
      'nothing',
      'undefined',
      'function',
      'null',
      'numbers',
      'date',
      'map',
    ])
    expect(at(attributes, 0).value.stringValue).toBe('home key')
    const first = at(at(at(parsed.resourceSpans, 0).scopeSpans, 0).spans, 0).attributes
    expect(at(first, 1).value.stringValue).toBe('{"path":"~/notes.txt"}')
    expect(parsed.tokens).toEqual(['[redacted]', '[redacted]', 'password=[redacted]', 'task-[redacted]'])
  })

  it('writes in pieces around the chunk size, a long leaf as one piece of its own', async () => {
    const chunkChars = 64
    const span = (index: number): Record<string, unknown> => ({
      traceId: '0af7651916cd43dd8448eb211c80319c',
      spanId: `b7ad6b716920333${index}`,
      name: `chat model-${index}`,
      kind: 3,
      startTimeUnixNano: '1544712660000000000',
      endTimeUnixNano: '1544712661000000000',
      attributes: [{ key: 'gen_ai.request.model', value: { stringValue: `model-${index}` } }],
    })
    const value = { resourceSpans: [{ scopeSpans: [{ spans: Array.from({ length: 3_000 }, (_, i) => span(i)) }] }] }
    const target = new RecordingTarget()
    await writeJson(target, value, { redaction: undefined, chunkChars })
    expect(target.text).toBe(JSON.stringify(value, null, 2))
    expect(target.writes.length).toBeGreaterThan(100)
    // Small pieces are joined up to the chunk size, plus the piece that crossed it.
    for (const write of target.writes) {
      expect(write.length).toBeLessThan(2 * chunkChars)
    }

    const leaf = 'x'.repeat(1_000)
    const withLeaf = {
      resourceSpans: [
        { scopeSpans: [{ spans: [{ ...span(0), attributes: [{ key: 'k', value: { stringValue: leaf } }] }] }] },
      ],
    }
    const leafy = new RecordingTarget()
    await writeJson(leafy, withLeaf, { redaction: undefined, chunkChars })
    expect(leafy.text).toBe(JSON.stringify(withLeaf, null, 2))
    const alone = leafy.writes.filter(write => write.length >= 2 * chunkChars)
    expect(alone).toEqual([JSON.stringify(leaf)])
  })

  it('stops at a write that fails and reports its error', async () => {
    const failure = new Error('disk went away')
    let writes = 0
    const target: JsonTarget = {
      writeFile: async () => {
        writes += 1
        if (writes === 3) {
          throw failure
        }
      },
    }
    await expect(writeJson(target, request(), { redaction: undefined, chunkChars: 8 })).rejects.toBe(failure)
    expect(writes).toBe(3)
  })
})
