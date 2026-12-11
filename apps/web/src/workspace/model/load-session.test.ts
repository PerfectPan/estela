import type { ReportTrace, TraceViewAppend, TraceViewResult } from '@rivus/estela-core'
import type { TraceFollowEvent } from '@rivus/estela-rpc'
import type { Trace } from '@rivus/estela-schema'
import type { LoadClient } from './load-session.ts'
import { createRoot } from 'solid-js'
import { describe, expect, it } from 'vite-plus/test'
import { NoLogError, StaleError } from './load-errors.ts'
import { createSessionLoad, reportSession } from './load-session.ts'

type Status = LoadClient['status']

const trace: Trace = {
  schema: 'estela',
  agent: 'claude-code',
  session: { id: 's' },
  capabilities: [],
  agents: [],
  events: [],
  skipped: [],
}

/** A fake DevFrame client: `get-trace-view` resolves when `finish` is called, or fails with `reject`. */
function fakeClient(options: { viewError?: string } = {}) {
  const listeners = new Set<(status: Status) => void>()
  let finish: (() => void) | undefined
  let rejectView: ((error: Error) => void) | undefined
  let cancelled = 0
  const chunks: { bytesRead: number; totalBytes: number }[] = []
  const client: LoadClient = {
    status: 'connected',
    onStatus: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    loadTrace: async () => ({ loadId: 'id-1', cached: false, totalBytes: 100 }),
    traceView: async () => {
      if (options.viewError) {
        throw new Error(options.viewError)
      }
      await new Promise<void>((resolve, reject) => {
        finish = resolve
        rejectView = reject
      })
      return { traceId: 'r', trace, summary: { turns: 1 }, bytes: 1 }
    },
    event: async () => {
      throw new Error('unexpected get-event')
    },
    subscribe: () => ({
      cancel: () => {
        cancelled += 1
      },
      async *[Symbol.asyncIterator]() {
        for (const chunk of chunks) {
          yield chunk
        }
      },
    }),
  }
  return {
    client,
    chunks,
    finish: () => finish?.(),
    drop: (status: Status) => {
      client.status = status
      for (const listener of listeners) {
        listener(status)
      }
      rejectView?.(new Error('socket closed'))
    },
    cancelled: () => cancelled,
  }
}

function event(id: string, text: string) {
  return {
    id,
    seq: 0,
    ts: 0,
    kind: 'user' as const,
    payload: { text },
    source: { file: '0', offset: 0, length: 1, line: 1 },
  }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe('createSessionLoad', () => {
  it('shows progress, then the view', async () => {
    const fake = fakeClient()
    fake.chunks.push({ bytesRead: 40, totalBytes: 100 })
    const { load, dispose } = createRoot(stop => ({
      load: createSessionLoad('r', async () => fake.client),
      dispose: stop,
    }))
    await tick()
    expect(load.state()).toEqual({ status: 'loading', bytesRead: 40, totalBytes: 100 })
    fake.finish()
    await tick()
    const state = load.state()
    expect(state.status).toBe('ready')
    expect(state.status === 'ready' && state.session.summary).toEqual({ turns: 1 })
    dispose()
    expect(fake.cancelled()).toBe(1)
  })

  it('splits an agent error into agent, file, line, and reason', async () => {
    const fake = fakeClient({ viewError: 'claude-code: ~/.claude/projects/a/s.jsonl:3: unknown format generation' })
    const load = createRoot(() => createSessionLoad('r', async () => fake.client))
    await tick()
    expect(load.state()).toEqual({
      status: 'error',
      failure: {
        agent: 'claude-code',
        file: '~/.claude/projects/a/s.jsonl',
        line: 3,
        reason: 'unknown format generation',
      },
    })
  })

  it('keeps any other message as the reason', async () => {
    const fake = fakeClient({ viewError: 'unknown trace id: ffff' })
    const load = createRoot(() => createSessionLoad('r', async () => fake.client))
    await tick()
    expect(load.state()).toEqual({ status: 'error', failure: { reason: 'unknown trace id: ffff' } })
  })

  it('ends the load as "connection lost" when the socket drops, since DevFrame does not reconnect', async () => {
    const fake = fakeClient()
    const load = createRoot(() => createSessionLoad('r', async () => fake.client))
    await tick()
    expect(load.state().status).toBe('loading')
    fake.drop('disconnected')
    await tick()
    expect(load.state()).toEqual({ status: 'error', failure: { reason: 'connection lost', lost: true } })
    expect(fake.cancelled()).toBe(1)
  })

  it('reports a lost connection when the socket is already closed', async () => {
    const fake = fakeClient()
    fake.client.status = 'error'
    const load = createRoot(() => createSessionLoad('r', async () => fake.client))
    await tick()
    expect(load.state()).toEqual({ status: 'error', failure: { reason: 'connection lost', lost: true } })
  })

  it('maps NoLogError to a noLog failure', async () => {
    const fake = fakeClient()
    fake.client.traceView = async () => {
      throw new NoLogError()
    }
    const load = createRoot(() => createSessionLoad('r', async () => fake.client))
    await tick()
    expect(load.state()).toEqual({
      status: 'error',
      failure: { reason: 'This session has no log on disk yet.', noLog: true },
    })
  })

  it('reloads when event() rejects with StaleError', async () => {
    let opens = 0
    const fake = fakeClient()
    fake.client.traceView = async () => {
      opens += 1
      return { traceId: `r-${opens}`, trace, summary: { turns: opens }, bytes: 1 }
    }
    fake.client.event = async () => {
      throw new StaleError()
    }
    const load = createRoot(() => createSessionLoad('', async () => fake.client))
    await tick()
    const first = load.state()
    expect(first.status).toBe('ready')
    if (first.status !== 'ready') {
      return
    }
    expect(first.session.traceId).toBe('r-1')
    await expect(first.session.event('e1')).rejects.toBeInstanceOf(StaleError)
    await tick()
    const second = load.state()
    expect(second.status).toBe('ready')
    expect(second.status === 'ready' && second.session.traceId).toBe('r-2')
  })

  it('keeps ready state on non-stale event() error by default and fails the load when failOnEventError is true', async () => {
    const fakePage = fakeClient()
    fakePage.client.traceView = async () => ({ traceId: 'r-1', trace, summary: { turns: 1 }, bytes: 1 })
    fakePage.client.event = async () => {
      throw new Error('transport closed')
    }
    const pageLoad = createRoot(() => createSessionLoad('r-1', async () => fakePage.client))
    await tick()
    const pageReady = pageLoad.state()
    expect(pageReady.status).toBe('ready')
    if (pageReady.status === 'ready') {
      await expect(pageReady.session.event('e1')).rejects.toThrow('transport closed')
    }
    expect(pageLoad.state().status).toBe('ready')

    const fakeEmbed = fakeClient()
    fakeEmbed.client.traceView = async () => ({ traceId: 'r-1', trace, summary: { turns: 1 }, bytes: 1 })
    fakeEmbed.client.event = async () => {
      throw new Error('transport closed')
    }
    const embedLoad = createRoot(() => createSessionLoad('', async () => fakeEmbed.client, { failOnEventError: true }))
    await tick()
    const embedReady = embedLoad.state()
    expect(embedReady.status).toBe('ready')
    if (embedReady.status === 'ready') {
      await expect(embedReady.session.event('e1')).rejects.toThrow('transport closed')
    }
    expect(embedLoad.state()).toEqual({
      status: 'error',
      failure: { reason: 'transport closed' },
    })
  })

  it("serves a report's included events in full and marks the rest", async () => {
    const report: ReportTrace = {
      trace: { ...trace, events: [event('a', 'short'), event('b', 'short')] },
      summary: {},
      events: [{ ...event('a', 'full text'), original: { raw: true } }],
      total: 2,
      truncated: true,
    }
    const session = reportSession(report)
    expect(await session.event('a')).toMatchObject({ payload: { text: 'full text' }, original: { raw: true } })
    expect(await session.event('b')).toMatchObject({ payload: { text: 'short' }, notInReport: true })
    await expect(session.event('c')).rejects.toThrow('unknown event c')
  })
})

function followQueue() {
  const queue: TraceFollowEvent[] = []
  let wake: (() => void) | undefined
  let done = false
  let cancels = 0
  return {
    push(item: TraceFollowEvent) {
      queue.push(item)
      wake?.()
      wake = undefined
    },
    end() {
      done = true
      wake?.()
      wake = undefined
    },
    cancels: () => cancels,
    stream: () => ({
      cancel: () => {
        cancels += 1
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

function makeDelta(baseRevision: number, revision: number, id: string, text: string): TraceViewAppend {
  return {
    traceId: 'r',
    baseRevision,
    revision,
    events: [event(id, text)],
    session: trace.session,
    agents: [],
    skipped: [],
    sourceFiles: ['s.jsonl'],
    view: { maxString: 4096, withinBudget: true },
    summary: { turns: revision },
    bytes: 50 * revision,
  }
}

describe('createSessionLoad live follow', () => {
  it('applies matching append deltas in place and falls back to traceView on reset or revision gap', async () => {
    const q = followQueue()
    let viewCalls = 0
    let currentView: TraceViewResult = {
      traceId: 'r',
      trace: { ...trace, events: [event('e1', 'first')], sourceFiles: ['s.jsonl'] },
      summary: { turns: 1 },
      bytes: 10,
      revision: 1,
    }
    const client: LoadClient = {
      status: 'connected',
      onStatus: () => () => {},
      loadTrace: async () => ({ loadId: 'l1', cached: true, totalBytes: 10 }),
      traceView: async () => {
        viewCalls += 1
        return currentView
      },
      event: async () => {
        throw new Error('unexpected')
      },
      subscribe: () => ({
        cancel: () => {},
        async *[Symbol.asyncIterator]() {},
      }),
      followTrace: async () => ({ followId: 'f1', revision: 1 }),
      subscribeFollow: () => q.stream(),
    }

    const { load, dispose } = createRoot(stop => ({
      load: createSessionLoad('r', async () => client),
      dispose: stop,
    }))
    await tick()
    expect(load.follow.supported()).toBe(true)
    expect(load.follow.following()).toBe(true)
    expect(viewCalls).toBe(1)

    // Matching append delta applies directly without calling traceView.
    q.push({ kind: 'append', revision: 2, updatedAt: 1, delta: makeDelta(1, 2, 'e2', 'second') })
    await tick()
    expect(viewCalls).toBe(1)
    const afterAppend = load.state()
    expect(afterAppend.status).toBe('ready')
    if (afterAppend.status === 'ready') {
      expect(afterAppend.session.trace.events.map(item => item.id)).toEqual(['e1', 'e2'])
      expect(afterAppend.session.summary).toEqual({ turns: 2 })
    }

    // Missed baseRevision falls back to traceView.
    currentView = {
      ...currentView,
      trace: { ...currentView.trace, events: [event('e1', 'first'), event('e2', 'second'), event('e4', 'fourth')] },
      summary: { turns: 4 },
      revision: 4,
    }
    q.push({ kind: 'append', revision: 4, updatedAt: 2, delta: makeDelta(3, 4, 'e4', 'fourth') })
    await tick()
    expect(viewCalls).toBe(2)
    const afterGap = load.state()
    expect(afterGap.status === 'ready' && afterGap.session.trace.events.map(item => item.id)).toEqual([
      'e1',
      'e2',
      'e4',
    ])

    // Explicit reset pulls traceView.
    currentView = { ...currentView, summary: { turns: 5 }, revision: 5 }
    q.push({ kind: 'reset', revision: 5, updatedAt: 3 })
    await tick()
    expect(viewCalls).toBe(3)
    expect(
      load.state().status === 'ready'
        && (load.state() as { status: 'ready'; session: { summary: unknown } }).session.summary,
    ).toEqual({ turns: 5 })

    dispose()
    expect(q.cancels()).toBe(1)
  })

  it('keeps the open view on transient errors, supports pause/resume, and recovers from NoLogError', async () => {
    const queues: ReturnType<typeof followQueue>[] = []
    let noLog = true
    let pullFails = false
    let followCalls = 0
    let viewRev = 1
    const client: LoadClient = {
      status: 'connected',
      onStatus: () => () => {},
      loadTrace: async () => ({ loadId: 'l1', cached: false, totalBytes: 0 }),
      traceView: async () => {
        if (noLog) {
          throw new NoLogError()
        }
        if (pullFails) {
          throw new Error('sqlite busy')
        }
        return {
          traceId: 'r',
          trace: { ...trace, events: [event(`e${viewRev}`, `msg-${viewRev}`)] },
          summary: { turns: viewRev },
          bytes: 10,
          revision: viewRev,
        }
      },
      event: async () => {
        throw new Error('unexpected')
      },
      subscribe: () => ({
        cancel: () => {},
        async *[Symbol.asyncIterator]() {},
      }),
      followTrace: async () => {
        followCalls += 1
        return { followId: `f-${followCalls}`, revision: viewRev }
      },
      subscribeFollow: () => {
        const q = followQueue()
        queues.push(q)
        return q.stream()
      },
    }

    const { load, dispose } = createRoot(stop => ({
      load: createSessionLoad('r', async () => client),
      dispose: stop,
    }))
    await tick()
    expect(load.state()).toEqual({
      status: 'error',
      failure: { reason: 'This session has no log on disk yet.', noLog: true },
    })
    expect(queues).toHaveLength(1)

    // Still no log on first signal -> stays on no-log without flashing loading.
    queues[0]!.push({ kind: 'reset', revision: 1, updatedAt: 1 })
    await tick()
    expect(load.state().status).toBe('error')

    // Log appears -> transitions directly into ready + active follow.
    noLog = false
    queues[0]!.push({ kind: 'reset', revision: 1, updatedAt: 2 })
    await tick()
    await tick()
    expect(load.state().status).toBe('ready')
    expect(queues).toHaveLength(2)

    // Server error event keeps view interactive and records non-blocking follow error.
    queues[1]!.push({ kind: 'error', revision: 1, updatedAt: 3, reason: 'partial line' })
    await tick()
    expect(load.state().status).toBe('ready')
    expect(load.follow.error()).toBe('partial line')

    // Failed reset pull also preserves last good view.
    pullFails = true
    queues[1]!.push({ kind: 'reset', revision: 2, updatedAt: 4 })
    await tick()
    expect(load.state().status).toBe('ready')
    expect(load.follow.error()).toBe('sqlite busy')

    // Pause cancels stream and clears error; resume re-subscribes and catches up.
    load.follow.setFollowing(false)
    expect(load.follow.following()).toBe(false)
    expect(load.follow.error()).toBeUndefined()
    expect(queues[1]!.cancels()).toBe(1)

    pullFails = false
    viewRev = 3
    load.follow.setFollowing(true)
    await tick()
    expect(queues).toHaveLength(3)
    const resumed = load.state()
    expect(resumed.status).toBe('ready')
    if (resumed.status === 'ready') {
      expect(resumed.session.summary).toEqual({ turns: 3 })
    }
    dispose()
  })
})
