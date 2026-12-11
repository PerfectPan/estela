import type { StreamSink } from 'devframe/utils/streaming-channel'
import { createStreamSink } from 'devframe/utils/streaming-channel'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createReportSource, createServerFunctions, SUBSCRIBE_GRACE_MS } from '../index.ts'
import { TraceStore } from '../store/trace-store.ts'
import {
  createFollowTrace,
  TRACE_FOLLOW_CHANNEL,
  type FollowRpcContext,
  type TraceFollowEvent,
  type TraceFollowHandle,
  type TraceFollowSource,
} from './trace-follow.ts'

function followHarness(source?: TraceFollowSource) {
  const sinks: StreamSink<TraceFollowEvent>[] = []
  const chunks = new Map<string, TraceFollowEvent[]>()
  const owner: { subscribedStreams?: Set<string> } = {}
  const ctx: FollowRpcContext = {
    rpc: {
      getCurrentRpcSession: () => ({ meta: owner }),
      streaming: {
        create: () => ({
          start: () => {
            const sink = createStreamSink<TraceFollowEvent>({ replayWindow: 1 })
            const list: TraceFollowEvent[] = []
            chunks.set(sink.id, list)
            sink.events.on('chunk', (_seq, chunk) => list.push(chunk))
            sinks.push(sink)
            return sink
          },
        }),
      },
    },
  }
  const definition = createFollowTrace(source)
  return { definition, ctx, sinks, chunks, owner }
}

async function getHandler(h: ReturnType<typeof followHarness>) {
  const setup = await h.definition.setup!(h.ctx)
  return setup.handler!
}

describe('follow-trace RPC', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('streams initial watching status, forwards follow events, and releases on cancel', async () => {
    const listeners = new Set<(event: TraceFollowEvent) => void>()
    let releases = 0
    const source: TraceFollowSource = {
      follow: async () => {
        const handle: TraceFollowHandle = {
          revision: 3,
          onEvent: listener => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
          release: () => {
            releases += 1
          },
        }
        return handle
      },
    }

    const h = followHarness(source)
    const handler = await getHandler(h)
    const started = await handler({ traceId: 'abc' })
    expect(started.revision).toBe(3)
    expect(h.sinks).toHaveLength(1)
    h.owner.subscribedStreams = new Set([`estela:${TRACE_FOLLOW_CHANNEL}\x1F${started.followId}`])

    const emitted: TraceFollowEvent = { kind: 'reset', revision: 4, updatedAt: 1000 }
    for (const listener of listeners) {
      listener(emitted)
    }

    expect(h.chunks.get(started.followId)).toEqual([
      expect.objectContaining({ kind: 'watching', revision: 3 }),
      emitted,
    ])
    expect(releases).toBe(0)

    h.sinks[0]!.abort('client cancelled')
    expect(releases).toBe(1)
    expect(listeners.size).toBe(0)
  })

  it('aborts and releases the watch handle if the client never subscribes within SUBSCRIBE_GRACE_MS', async () => {
    vi.useFakeTimers()
    let released = false
    const source: TraceFollowSource = {
      follow: async () => ({
        revision: 1,
        onEvent: () => () => {},
        release: () => {
          released = true
        },
      }),
    }

    const h = followHarness(source)
    const handler = await getHandler(h)
    await handler({ traceId: 'abc' })
    expect(released).toBe(false)

    vi.advanceTimersByTime(SUBSCRIBE_GRACE_MS)
    expect(released).toBe(true)
    expect(h.sinks[0]!.signal.aborted).toBe(true)
  })

  it('rejects missing traceId and unavailable follow source cleanly', async () => {
    const h = followHarness(undefined)
    const handler = await getHandler(h)
    await expect(handler({ traceId: 'abc' })).rejects.toThrow('live follow is not available on this server')
    await expect(handler({} as { traceId: string })).rejects.toThrow('follow-trace needs a trace id')
  })

  it('is registered at the tail of createServerFunctions without shifting earlier function indices', () => {
    const store = new TraceStore({
      resolve: () => undefined,
      fs: {
        read: async function* () {
          yield new Uint8Array()
        },
        stat: async () => undefined,
      },
      load: async () => {
        throw new Error('unused')
      },
    })
    const fns = createServerFunctions({ store, reportSource: createReportSource() })
    expect(fns.map(fn => fn.name)).toEqual([
      'list-sessions',
      'load-trace',
      'get-trace-view',
      'get-event',
      'reconstruct',
      'export-report',
      'follow-trace',
    ])
  })
})
