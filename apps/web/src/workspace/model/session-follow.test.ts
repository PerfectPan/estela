import type { TraceViewResult } from '@rivus/estela-core'
import type { TraceFollowEvent } from '@rivus/estela-rpc'
import type { Trace, TraceEvent } from '@rivus/estela-schema'
import { createRoot } from 'solid-js'
import { describe, expect, it } from 'vite-plus/test'
import { StaleError } from './load-errors.ts'
import { createSessionLoad, type LoadClient } from './load-session.ts'

function userEvent(id: string, text: string): TraceEvent {
  return {
    id,
    seq: 0,
    ts: 1000,
    kind: 'user',
    payload: { text },
    source: { file: '0', offset: 0, length: 1, line: 1 },
  }
}

const baseTrace: Trace = {
  schema: 'estela',
  agent: 'claude',
  session: { id: 's1' },
  capabilities: [],
  agents: [],
  events: [userEvent('e1', 'hello')],
  sourceFiles: ['s.jsonl'],
  skipped: [],
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function followQueue() {
  const queue: TraceFollowEvent[] = []
  let wake: (() => void) | undefined
  let done = false
  return {
    push(item: TraceFollowEvent) {
      queue.push(item)
      wake?.()
      wake = undefined
    },
    stream: () => ({
      cancel: () => {
        done = true
        wake?.()
        wake = undefined
      },
      async *[Symbol.asyncIterator]() {
        while (true) {
          if (queue.length > 0) {
            yield queue.shift()!
            continue
          }
          if (done) {
            return
          }
          await new Promise<void>(resolve => {
            wake = resolve
          })
        }
      },
    }),
  }
}

describe('session-follow edge cases', () => {
  it('binds standalone get-event calls to the displayed revision and drains resumed catch-up pulls across generations', async () => {
    const q1 = followQueue()
    const q2 = followQueue()
    let followCount = 0
    const eventCalls: { traceId: string; id: string; revision?: number }[] = []

    let releaseFirstReset!: (value: TraceViewResult) => void
    let viewCalls = 0
    const client: LoadClient = {
      status: 'connected',
      onStatus: () => () => {},
      loadTrace: async () => ({ loadId: 'l1', cached: true, totalBytes: 10 }),
      traceView: async () => {
        viewCalls += 1
        if (viewCalls === 1) {
          return { traceId: 'r', trace: baseTrace, summary: { turns: 1 }, bytes: 10, revision: 1 }
        }
        if (viewCalls === 2) {
          return new Promise<TraceViewResult>(resolve => {
            releaseFirstReset = resolve
          })
        }
        return {
          traceId: 'r',
          trace: { ...baseTrace, events: [userEvent('e1', 'hello'), userEvent('e2', 'resumed')] },
          summary: { turns: 2 },
          bytes: 20,
          revision: 3,
        }
      },
      event: async (traceId, id, revision) => {
        eventCalls.push({ traceId, id, revision })
        return { ...userEvent(id, 'hello'), original: { ok: true } }
      },
      subscribe: () => ({ cancel: () => {}, async *[Symbol.asyncIterator]() {} }),
      followTrace: async () => {
        followCount += 1
        return { followId: `f-${followCount}`, revision: followCount === 1 ? 1 : 3 }
      },
      subscribeFollow: () => (followCount === 1 ? q1.stream() : q2.stream()),
    }

    const load = createRoot(() => createSessionLoad('r', async () => client))
    await tick()
    const first = load.state()
    expect(first.status).toBe('ready')
    if (first.status !== 'ready') {
      return
    }
    await first.session.event('e1')
    expect(eventCalls).toEqual([{ traceId: 'r', id: 'e1', revision: 1 }])

    // Start a reset pull in gen 1, then pause & resume (gen 3) while the gen-1 pull is still in flight.
    q1.push({ kind: 'reset', revision: 2, updatedAt: 1 })
    await tick()
    expect(viewCalls).toBe(2)

    load.follow.setFollowing(false)
    load.follow.setFollowing(true)
    await tick()

    // Resolving the stale gen-1 pull must drain the active gen-3 catch-up pull for revision 3.
    releaseFirstReset({
      traceId: 'r',
      trace: { ...baseTrace, events: [userEvent('e1', 'stale-gen')] },
      summary: { turns: 1 },
      bytes: 10,
      revision: 2,
    })
    await tick()
    await tick()
    expect(viewCalls).toBe(3)
    const after = load.state()
    expect(after.status === 'ready' && after.session.trace.events.map(e => e.id)).toEqual(['e1', 'e2'])
    if (after.status === 'ready') {
      await after.session.event('e2')
      expect(eventCalls.at(-1)).toEqual({ traceId: 'r', id: 'e2', revision: 3 })
    }
  })

  it('ignores StaleError and failOnEventError rejections from a superseded embedded snapshot', async () => {
    const q = followQueue()
    let openCalls = 0
    let rejectOldEvent!: (err: unknown) => void
    const client: LoadClient = {
      status: 'connected',
      onStatus: () => () => {},
      loadTrace: async () => ({ loadId: 'l1', cached: true, totalBytes: 10 }),
      traceView: async () => {
        openCalls += 1
        return { traceId: 'stamp-1', trace: baseTrace, summary: { turns: 1 }, bytes: 10, revision: 1 }
      },
      refreshView: async current => {
        if (current.traceId === 'stamp-1') {
          return {
            traceId: 'stamp-2',
            trace: { ...baseTrace, events: [userEvent('e1', 'hello'), userEvent('e2', 'fresh')] },
            summary: { turns: 2 },
            bytes: 20,
            revision: 2,
          }
        }
        return undefined
      },
      event: async traceId => {
        if (traceId === 'stamp-1') {
          return new Promise((_resolve, reject) => {
            rejectOldEvent = reject
          })
        }
        return { ...userEvent('e2', 'fresh'), original: { fresh: true } }
      },
      subscribe: () => ({ cancel: () => {}, async *[Symbol.asyncIterator]() {} }),
      followTrace: async () => ({ followId: 'f1', revision: 1 }),
      subscribeFollow: () => q.stream(),
    }

    const load = createRoot(() => createSessionLoad('', async () => client, { failOnEventError: true }))
    // Initial load settles on stamp-1; catch-up refresh rotates to stamp-2 if we hold it or fire reset.
    await tick()
    const current = load.state()
    expect(current.status).toBe('ready')
    if (current.status !== 'ready') {
      return
    }
    expect(current.session.traceId).toBe('stamp-2')
    expect(openCalls).toBe(1)

    // Simulate a slow event request issued against stamp-1 failing after stamp-2 became active.
    const superseded = client.event('stamp-1', 'e1')
    // Also check through makeSession directly by rotating stamp-2 -> stamp-3 while stamp-2 event is in flight.
    let rejectStamp2!: (err: unknown) => void
    client.event = async () =>
      new Promise((_resolve, reject) => {
        rejectStamp2 = reject
      })
    client.refreshView = async () => ({
      traceId: 'stamp-3',
      trace: { ...baseTrace, events: [userEvent('e1', 'hello'), userEvent('e2', 'fresh'), userEvent('e3', 'v3')] },
      summary: { turns: 3 },
      bytes: 30,
      revision: 3,
    })

    const oldRead = current.session.event('e1')
    q.push({ kind: 'reset', revision: 3, updatedAt: 2 })
    await tick()
    const s3 = load.state()
    expect(s3.status === 'ready' && s3.session.traceId).toBe('stamp-3')

    rejectStamp2(new StaleError('old stamp'))
    await expect(oldRead).rejects.toBeInstanceOf(StaleError)
    await tick()
    // Newer healthy snapshot stays ready without reloading or failing.
    const afterStale = load.state()
    expect(afterStale.status).toBe('ready')
    expect(afterStale.status === 'ready' && afterStale.session.traceId).toBe('stamp-3')
    expect(openCalls).toBe(1)

    rejectOldEvent(new Error('old'))
    await expect(superseded).rejects.toThrow('old')
  })
})
