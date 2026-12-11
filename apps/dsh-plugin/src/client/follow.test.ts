import type { TraceViewAppend, TraceViewResult } from '@rivus/estela-rpc/trace-store'
import { afterAll, afterEach, describe, expect, it, vi } from 'vite-plus/test'

// `@rivus/estela-web/embed` extends `HTMLElement` and delegates Solid click events on `window.document`.
const stubbedDom = vi.hoisted(() => {
  if (typeof globalThis.window === 'undefined') {
    const doc = { addEventListener() {} }
    Object.assign(globalThis, { window: { document: doc }, document: doc, HTMLElement: class {} })
    return true
  }
  return false
})

import { NoLogError } from '@rivus/estela-web/embed'
import { CHANNEL, type ChannelEndpoint, type ChannelInput, type ChannelResult } from '../contract/channel.ts'
import { createSessionFollower, DSH_FLUSH_SETTLE_MS, SUBAGENT_TICK_MS, TRAILING_RETRY_MS } from './follow.ts'
import { createEstelaSource } from './source.ts'
import type {
  ClientRpc,
  ClientRpcResult,
  ClientSessions,
  SessionEventWindowLike,
  SessionSnapshotLike,
} from './types.ts'

afterEach(() => {
  vi.useRealTimers()
})

afterAll(() => {
  if (stubbedDom) {
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'HTMLElement')
  }
})

function fakeBinding(initialRunning = false) {
  let eventSnap: SessionEventWindowLike = { entries: [], revision: 0, change: { kind: 'replace', entries: [] } }
  let sessionSnap: SessionSnapshotLike = { running: initialRunning, openState: 'open' }
  const eventListeners = new Set<() => void>()
  const sessionListeners = new Set<() => void>()

  const sessions: ClientSessions = {
    binding: id =>
      id === 'sess-1'
        ? {
            sessionId: id,
            eventSource: {
              getSnapshot: () => eventSnap,
              subscribe: fn => {
                eventListeners.add(fn)
                return () => eventListeners.delete(fn)
              },
            },
            session: {
              getSnapshot: () => sessionSnap,
              subscribe: fn => {
                sessionListeners.add(fn)
                return () => sessionListeners.delete(fn)
              },
            },
          }
        : undefined,
  }

  return {
    sessions,
    listenerCounts: () => ({ events: eventListeners.size, session: sessionListeners.size }),
    emitEvents(change: SessionEventWindowLike['change'], entries = eventSnap.entries) {
      eventSnap = { entries, revision: eventSnap.revision + 1, change }
      for (const fn of eventListeners) {
        fn()
      }
    },
    emitSession(patch: Partial<SessionSnapshotLike>) {
      sessionSnap = { ...sessionSnap, ...patch }
      for (const fn of sessionListeners) {
        fn()
      }
    },
  }
}

function viewOf(traceId: string): TraceViewResult {
  return {
    traceId,
    trace: {
      schema: 'estela',
      agent: 'dsh',
      session: { id: 'sess-1' },
      capabilities: [],
      agents: [{ id: 'main' }],
      events: [],
      skipped: [],
    },
    summary: {},
    bytes: 10,
    revision: 1,
  }
}

describe('createSessionFollower', () => {
  it('debounces durable events, ignores transient chunks and prepend, ticks only while running, and cleans up', () => {
    vi.useFakeTimers()
    const fake = fakeBinding(false)
    const follower = createSessionFollower(fake.sessions, 'sess-1')
    expect(follower).toBeDefined()

    const updates: number[] = []
    const unsubscribe = follower!.subscribe(() => {
      updates.push(Date.now())
    })
    expect(fake.listenerCounts()).toEqual({ events: 1, session: 1 })

    // Idle session must never poll.
    vi.advanceTimersByTime(SUBAGENT_TICK_MS * 3)
    expect(updates).toHaveLength(0)

    // Transient streaming chunks and prepend history paging do not trigger refreshes.
    fake.emitEvents({ kind: 'append', entries: [{ type: 'transient' }] })
    fake.emitEvents({ kind: 'prepend', entries: [{ type: 'event' }] })
    vi.advanceTimersByTime(DSH_FLUSH_SETTLE_MS * 2)
    expect(updates).toHaveLength(0)

    // Durable event schedules one debounced update after DSH_FLUSH_SETTLE_MS.
    fake.emitEvents({ kind: 'append', entries: [{ type: 'event' }] })
    fake.emitEvents({ kind: 'settle-assistant' })
    vi.advanceTimersByTime(DSH_FLUSH_SETTLE_MS - 1)
    expect(updates).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(updates).toHaveLength(1)

    // If disk flush lagged (changed=false), noteRefresh arms exactly one trailing retry.
    follower!.noteRefresh(20, false)
    vi.advanceTimersByTime(TRAILING_RETRY_MS - 1)
    expect(updates).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(updates).toHaveLength(2)
    // A second unchanged refresh without a new durable event does not loop.
    follower!.noteRefresh(20, false)
    vi.advanceTimersByTime(TRAILING_RETRY_MS * 3)
    expect(updates).toHaveLength(2)

    // While running === true, subagent tick fires every SUBAGENT_TICK_MS; stops immediately when running turns false.
    fake.emitSession({ running: true })
    vi.advanceTimersByTime(SUBAGENT_TICK_MS)
    expect(updates).toHaveLength(3)
    fake.emitSession({ running: false })
    vi.advanceTimersByTime(DSH_FLUSH_SETTLE_MS)
    expect(updates).toHaveLength(4) // Flush notification when run finishes.
    vi.advanceTimersByTime(SUBAGENT_TICK_MS * 3)
    expect(updates).toHaveLength(4)

    unsubscribe()
    expect(fake.listenerCounts()).toEqual({ events: 0, session: 0 })
  })

  it('degrades gracefully when sessions is absent or binding throws, and enforces adaptive cooldown', () => {
    vi.useFakeTimers()
    expect(createSessionFollower(undefined, 'sess-1')).toBeUndefined()
    expect(
      createSessionFollower(
        {
          binding: () => {
            throw new Error('dsh internal error')
          },
        },
        'sess-1',
      ),
    ).toBeUndefined()

    const fake = fakeBinding(false)
    const follower = createSessionFollower(fake.sessions, 'sess-1')!
    let count = 0
    const off = follower.subscribe(() => {
      count += 1
    })

    // Previous refresh took 500 ms -> adaptive cooldown is 2000 ms (> 260 ms settle).
    follower.noteRefresh(500, true)
    fake.emitEvents({ kind: 'append', entries: [{ type: 'event' }] })
    vi.advanceTimersByTime(1999)
    expect(count).toBe(0)
    vi.advanceTimersByTime(1)
    expect(count).toBe(1)
    off()
  })

  it('covers a second durable notification arriving near the end of the settle window even when the first check saw a change', () => {
    vi.useFakeTimers()
    const fake = fakeBinding(false)
    const follower = createSessionFollower(fake.sessions, 'sess-1')!
    let updates = 0
    const off = follower.subscribe(() => {
      updates += 1
    })

    // First durable notification at t=0, second at t=250 ms.
    fake.emitEvents({ kind: 'append', entries: [{ type: 'event' }] })
    vi.advanceTimersByTime(DSH_FLUSH_SETTLE_MS - 10)
    fake.emitEvents({ kind: 'append', entries: [{ type: 'event' }] })

    // First check fires at t=260 ms; even though write #1 changed the stamp, write #2 has not settled yet.
    vi.advanceTimersByTime(10)
    expect(updates).toBe(1)
    follower.beginRefresh()
    vi.advanceTimersByTime(5)
    follower.noteRefresh(5, true)

    // Follow-up fires after the post-refresh cooldown / settle window (500 ms min cooldown).
    vi.advanceTimersByTime(499)
    expect(updates).toBe(1)
    vi.advanceTimersByTime(1)
    expect(updates).toBe(2)

    // Once the follow-up completes past the second settle window, no further timers run.
    follower.beginRefresh()
    follower.noteRefresh(5, true)
    vi.advanceTimersByTime(SUBAGENT_TICK_MS * 3)
    expect(updates).toBe(2)
    off()
  })

  it('enforces adaptive cooldown after a slow in-flight refresh finishes when active-run ticks arrived during it', () => {
    vi.useFakeTimers()
    const fake = fakeBinding(true)
    const follower = createSessionFollower(fake.sessions, 'sess-1')!
    let updates = 0
    const off = follower.subscribe(() => {
      updates += 1
    })

    // Start a slow 3,000 ms refresh while active-run subagent ticks fire at 2,500 ms.
    follower.beginRefresh()
    vi.advanceTimersByTime(SUBAGENT_TICK_MS)
    expect(updates).toBe(0)
    vi.advanceTimersByTime(500)
    // Refresh finishes taking 3,000 ms -> adaptive cooldown is 12,000 ms.
    follower.noteRefresh(3000, true)
    expect(updates).toBe(0)

    // Queued tick must wait the full 12,000 ms cooldown after completion, never firing back-to-back.
    vi.advanceTimersByTime(11_999)
    expect(updates).toBe(0)
    vi.advanceTimersByTime(1)
    expect(updates).toBe(1)
    off()
  })
})

describe('createEstelaSource live refresh', () => {
  it('skips trace/view when traceId is unchanged, decodes append deltas with sinceTraceId, and retries NoLogError once', async () => {
    vi.useFakeTimers()
    const fake = fakeBinding(false)
    let currentId: string | undefined
    const calls: Array<{ endpoint: string; payload: unknown }> = []

    const delta: TraceViewAppend = {
      traceId: 'trace-2',
      baseRevision: 1,
      revision: 2,
      events: [
        {
          id: 'u1',
          seq: 1,
          ts: 1000,
          kind: 'user',
          payload: { text: 'new turn' },
          source: { file: '0', offset: 0, length: 10, line: 1 },
        },
      ],
      session: { id: 'sess-1' },
      agents: [{ id: 'main' }],
      skipped: [],
      sourceFiles: ['session.v4.jsonl'],
      view: { maxString: 4096, withinBudget: true },
      summary: { turns: 1 },
      bytes: 80,
    }

    const rpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(
        _channel: typeof CHANNEL,
        endpoint: E,
        payload: ChannelInput<E>,
      ): Promise<ClientRpcResult<ChannelResult<E>>> {
        calls.push({ endpoint, payload })
        if (endpoint === 'session/open') {
          if (!currentId) {
            return { ok: false, error: { code: 'estela/no-log', message: 'no log yet' } }
          }
          return { ok: true, value: { traceId: currentId } as ChannelResult<E> }
        }
        if (endpoint === 'trace/view') {
          const input = payload as ChannelInput<'trace/view'>
          if (input.sinceTraceId) {
            return { ok: true, value: delta as ChannelResult<E> }
          }
          return { ok: true, value: viewOf(input.traceId) as ChannelResult<E> }
        }
        return { ok: false, error: { code: 'estela/failed', message: 'unexpected' } }
      },
    }

    const source = createEstelaSource(rpc, 'sess-1', fake.sessions)
    expect(source.subscribe).toBeDefined()

    let signals = 0
    const off = source.subscribe!(() => {
      signals += 1
    })

    // Durable event arrives before flush -> open() gets NoLogError -> arms single trailing retry.
    fake.emitEvents({ kind: 'append', entries: [{ type: 'event' }] })
    vi.advanceTimersByTime(DSH_FLUSH_SETTLE_MS)
    expect(signals).toBe(1)
    await expect(source.open()).rejects.toBeInstanceOf(NoLogError)
    vi.advanceTimersByTime(TRAILING_RETRY_MS)
    expect(signals).toBe(2)

    // Log appears -> open() succeeds.
    currentId = 'trace-1'
    const opened = await source.open()
    expect(opened.traceId).toBe('trace-1')

    // Unchanged stamp -> refresh() skips trace/view completely.
    calls.length = 0
    expect(await source.refresh!(opened)).toBeUndefined()
    expect(calls).toEqual([{ endpoint: 'session/open', payload: { sessionId: 'sess-1' } }])

    // Rotated stamp -> refresh() passes sinceTraceId and decodes the TraceViewAppend delta.
    currentId = 'trace-2'
    calls.length = 0
    const refreshed = await source.refresh!(opened)
    expect(refreshed).toEqual(delta)
    expect(calls).toEqual([
      { endpoint: 'session/open', payload: { sessionId: 'sess-1' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-2', sinceTraceId: 'trace-1' } },
    ])
    off()
  })
})
