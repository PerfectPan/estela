import type { LoadProgress } from '@rivus/estela-core'
import type { TraceFollowEvent } from '@rivus/estela-rpc'
import type { LoadClient } from '@/workspace/model/load-session.ts'
import { devframeClient, scopedClient } from './client.ts'

export async function connectSession(mode: 'snapshot' | 'live'): Promise<LoadClient> {
  const base = await devframeClient()
  const ctx = await scopedClient()
  const client: LoadClient = {
    get status() {
      return base.status
    },
    onStatus: listener => base.events.on('connection:status', status => listener(status)),
    loadTrace: traceId => ctx.rpc.call('load-trace', { traceId }),
    traceView: traceId => ctx.rpc.call('get-trace-view', { traceId }),
    event: (traceId, id, revision) =>
      ctx.rpc.call('get-event', revision === undefined ? { traceId, id } : { traceId, id, revision }),
    subscribe: (channel, id) => ctx.rpc.streaming.subscribe<LoadProgress>(channel, id),
  }
  if (mode === 'live') {
    client.followTrace = traceId => ctx.rpc.call('follow-trace', { traceId })
    client.subscribeFollow = (channel, id) => ctx.rpc.streaming.subscribe<TraceFollowEvent>(channel, id)
  }
  return client
}
