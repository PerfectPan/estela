import type { TraceFollowEvent } from '@rivus/estela-rpc'
import type { LoadClient } from '@/workspace/model/load-session.ts'
import type { WorkspaceSource } from './source.ts'

/**
 * Adapts a `WorkspaceSource` to the `LoadClient` that `createSessionLoad` takes.
 * `loadTrace` resolves immediately with `totalBytes: 0` so the loading panel shows the
 * indeterminate indicator, `subscribe` yields nothing, `traceView` calls `open()`, and
 * `event` forwards `(traceId, id)` for the current view. When `source.subscribe` is present,
 * exposes `followTrace`, `subscribeFollow`, and `refreshView` so live follow runs inside
 * `<estela-workspace>` through the same state machine as the standalone app.
 */
export function createSourceClient(source: WorkspaceSource): LoadClient {
  const base: LoadClient = {
    status: 'connected',
    onStatus: () => () => {},
    loadTrace: async () => ({ loadId: '', cached: false, totalBytes: 0 }),
    traceView: async () => source.open(),
    event: async (traceId, id) => source.event(traceId, id),
    subscribe: () => ({
      cancel: () => {},
      async *[Symbol.asyncIterator]() {
        // Embed sources do not stream byte progress; LoadingPanel falls back to "Loading…".
      },
    }),
  }

  if (source.subscribe === undefined) {
    return base
  }

  let seq = 0
  return {
    ...base,
    refreshView: source.refresh ? current => source.refresh!(current) : async () => source.open(),
    followTrace: async () => ({ followId: 'source', revision: seq }),
    subscribeFollow: () => {
      const queue: TraceFollowEvent[] = []
      let wake: (() => void) | undefined
      let done = false
      let unsubscribed = false
      let unsubscribe: (() => void) | undefined
      const stop = () => {
        if (unsubscribed) {
          return
        }
        unsubscribed = true
        done = true
        try {
          unsubscribe?.()
        } catch {
          // Host disposers must never throw into workspace cleanup.
        }
        wake?.()
        wake = undefined
      }
      unsubscribe = source.subscribe!(() => {
        if (done) {
          return
        }
        seq += 1
        queue.push({ kind: 'reset', revision: seq, updatedAt: Date.now() })
        wake?.()
        wake = undefined
      })
      return {
        cancel: stop,
        async *[Symbol.asyncIterator]() {
          try {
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
          } finally {
            stop()
          }
        },
      }
    },
  }
}
