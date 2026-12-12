import type { IndexEvent, SessionIndex } from '@rivus/estela-runtime-node'
import type { Trace } from '@rivus/estela-schema'
import type { LiveRow } from './rows.ts'
import { createNodePlatform } from '@rivus/agent-kit/node'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { loadSession } from '../sessions/load.ts'
import { homeRedaction } from '../sessions/redaction.ts'
import { ContentSearch } from './content-search.ts'

vi.mock('../sessions/load.ts', () => ({ loadSession: vi.fn<typeof loadSession>() }))

const home = '/fake-home/fixture'
const source = { file: 'private', offset: 0, line: 1, length: 12 }
const trace: Trace = {
  schema: 'estela',
  agent: 'fake',
  session: { id: 's' },
  capabilities: [],
  agents: [],
  events: [],
  skipped: [],
}

function row(i: number): LiveRow {
  return {
    traceId: String(i),
    target: { path: `/log/${i}`, agent: 'fake' },
    size: 1,
    sizeBytes: 1,
    mtimeMs: 1,
    lastActiveAt: i,
    revision: 1,
    pending: false,
  }
}

type Index = NonNullable<SessionIndex['content']>

function setup() {
  const saved: IndexEvent[] = []
  const index = {
    has: vi.fn<Index['has']>(() => false),
    put: vi.fn<Index['put']>((_row, events) => {
      saved.push(...events)
      return true
    }),
    search: vi.fn<Index['search']>(() => []),
  }
  const content = new ContentSearch(index, createNodePlatform({ home, env: {} }), undefined, homeRedaction(home))
  return { content, index, saved }
}

beforeEach(() => {
  vi.mocked(loadSession).mockReset().mockResolvedValue(trace)
})

describe('lazy event indexing', () => {
  it('waits for discovery and a query, then visits at most 64 new sessions per batch, newest first', async () => {
    const { content } = setup()
    expect(await content.search('older')).toMatchObject({ hits: [], pending: true })
    content.discovered(new Map(Array.from({ length: 65 }, (_, i) => [String(i), row(i)])))
    expect(loadSession).not.toHaveBeenCalled()
    const result = await content.search('recent')
    expect(result.pending).toBe(true)
    expect(vi.mocked(loadSession).mock.calls[0]?.[0]).toEqual(row(64).target)
    expect(vi.mocked(loadSession).mock.calls.length).toBeLessThanOrEqual(64)
    let next = result
    while (next.pending) {
      next = await content.search('older')
    }
    await content.search('again')
    expect(loadSession).toHaveBeenCalledTimes(65)
  })

  it('shares an in-flight read and never writes or searches after close', async () => {
    const { content, index } = setup()
    const gate = Promise.withResolvers<Trace>()
    vi.mocked(loadSession).mockReturnValueOnce(gate.promise)
    content.discovered(new Map([['0', row(0)]]))
    const first = content.search('first')
    const second = content.search('second')
    expect(loadSession).toHaveBeenCalledTimes(1)
    content.close()
    expect(vi.mocked(loadSession).mock.calls[0]?.[1].signal?.aborted).toBe(true)
    gate.resolve(trace)
    for (const result of await Promise.all([first, second])) {
      expect(result).toMatchObject({ hits: [], pending: false })
    }
    expect(index.put).not.toHaveBeenCalled()
    expect(index.search).not.toHaveBeenCalled()
  })

  it('skips cached sessions, oversized files and failed reads, aborting oversized streams before any write', async () => {
    const { content, index } = setup()
    const limit = 32 * 1024 * 1024
    const rows = [row(0), row(1), { ...row(2), size: limit }, { ...row(3), size: limit + 1 }]
    content.discovered(new Map(rows.map(item => [item.traceId, item])))
    index.has.mockReturnValueOnce(true)
    vi.mocked(loadSession)
      .mockImplementationOnce(async (_target, options) => {
        options.onProgress?.(limit + 1)
        return trace
      })
      .mockRejectedValueOnce(new Error('unreadable'))
    let result = await content.search('test')
    while (result.pending) {
      result = await content.search('test')
    }
    expect(result.skipped).toBe(3)
    expect(vi.mocked(loadSession).mock.calls[0]?.[1].signal?.aborted).toBe(true)
    expect(vi.mocked(loadSession).mock.calls.map(([target]) => target.path)).toEqual(['/log/1', '/log/0'])
    expect(index.put).not.toHaveBeenCalled()
  })

  it('indexes only addressable text, including a subagent and structured output with a labelled credential', async () => {
    const { content, saved } = setup()
    const result = { message: [`${home}/nested`, 'body'], password: 'somepass12345' }
    vi.mocked(loadSession).mockResolvedValueOnce({
      ...trace,
      events: [
        { id: 'user', seq: 0, ts: 1, source, kind: 'user', payload: { injected: true, text: 'ignore' } },
        { id: 'a', seq: 1, ts: 2, source, kind: 'assistant', payload: { text: 'earlier duplicate' } },
        { id: 'r', seq: 2, ts: 3, source, kind: 'reasoning', payload: { redacted: true, text: 'private' } },
        { id: 'a', seq: 3, ts: 4, source, agentId: 'child', kind: 'assistant', payload: { text: 'child\nmessage' } },
        { id: 't', seq: 4, ts: 5, source, kind: 'tool_result', payload: { callId: 'c', output: result } },
        { id: 'm', seq: 5, ts: 6, source, kind: 'tool_result', payload: { callId: 'm' } },
      ],
    })
    content.discovered(new Map([['0', row(0)]]))
    await content.search('child')
    expect(saved).toMatchObject([
      { position: 3, text: 'child message' },
      { position: 4, text: '{"message":["~/nested","body"],"password":"[redacted]"}' },
    ])
    expect(JSON.stringify(saved)).not.toContain('private')
  })
})
