// @vitest-environment happy-dom
import type { ListSessionsQuery, ListSessionsResult, SessionContentHit } from '@rivus/estela-rpc'
import { createRoot } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createSessionStore } from './session-store.ts'

const list = vi.fn<(method: string, query: ListSessionsQuery) => Promise<ListSessionsResult>>()
vi.mock('@/shell/client.ts', () => ({
  scopedClient: async () => ({
    rpc: {
      call: list,
      sharedState: async () => ({ on: () => () => {}, value: () => ({ revision: 0, pending: 0 }) }),
    },
  }),
}))

const initial: ListSessionsResult = {
  complete: true,
  rows: [{ traceId: 'a', agent: 'fake', pending: false, sizeBytes: 10, lastActiveAt: 42 }],
  agents: [],
  pricesVersion: 'fixture',
  contentEnabled: true,
  revision: 1,
  pending: 0,
}
const hit: SessionContentHit = {
  traceId: 'a',
  position: 2,
  kind: 'assistant',
  ts: 42,
  offset: 2,
  length: 3,
  before: 'first ',
  match: 'reply',
  after: '',
}
const found: ListSessionsResult = {
  ...initial,
  complete: false,
  rows: [],
  matches: ['a'],
  content: { hits: [hit], pending: false, skipped: 1 },
}
const pending = { ...found, matches: [], content: { hits: [], pending: true, skipped: 0 } }
let dispose: () => void

async function setup() {
  vi.useFakeTimers()
  list.mockReset().mockResolvedValue(initial)
  const store = createRoot(stop => {
    dispose = stop
    return createSessionStore()
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(store.contentEnabled()).toBe(true)
  list.mockClear()
  return store
}

afterEach(() => {
  dispose()
  vi.useRealTimers()
})

describe('content search in the session browser', () => {
  it('merges hits independently of row deltas and stops polling after the final batch', async () => {
    const store = await setup()
    list.mockResolvedValueOnce(pending).mockResolvedValueOnce(found)
    store.search('reply')
    await vi.advanceTimersByTimeAsync(0)
    expect(store.searching()).toBe(true)
    expect(store.matches()?.size).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(list).toHaveBeenCalledTimes(2)
    expect(list).toHaveBeenLastCalledWith('list-sessions', { query: 'reply', since: 1 })
    expect(store.hits().get('a')).toEqual(hit)
    expect(store.searching()).toBe(false)
    expect(store.skipped()).toBe(1)
    expect(store.rows()).toEqual(initial.rows)
    store.search('  ')
    expect(store.matches()).toBeUndefined()
    expect(store.hits().size).toBe(0)
    expect(store.skipped()).toBe(0)
  })

  it('ignores late responses and errors even during debounce, and cancels scheduled work on clear or disposal', async () => {
    const store = await setup()
    const old = Promise.withResolvers<ListSessionsResult>()
    const failed = Promise.withResolvers<ListSessionsResult>()
    list.mockReturnValueOnce(old.promise).mockReturnValueOnce(failed.promise).mockResolvedValue(pending)
    store.search('first')
    await vi.advanceTimersByTimeAsync(0)
    store.search('second')
    await vi.advanceTimersByTimeAsync(0)
    store.search('third', 100)
    old.resolve(found)
    failed.reject(new Error('stale failure'))
    await vi.advanceTimersByTimeAsync(10)
    expect(store.hits().size).toBe(0)
    expect(store.error()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(list).toHaveBeenCalledTimes(3)
    store.search('')
    await vi.advanceTimersByTimeAsync(1000)
    expect(list).toHaveBeenCalledTimes(3)
    store.search('fourth')
    await vi.advanceTimersByTimeAsync(0)
    dispose()
    await vi.advanceTimersByTimeAsync(1000)
    expect(list).toHaveBeenCalledTimes(4)
  })
})
