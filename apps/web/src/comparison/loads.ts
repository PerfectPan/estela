import type { LoadClient } from '@/workspace/model/load-session.ts'
import { createEffect, createMemo, createSignal, mapArray } from 'solid-js'
import { createSessionLoad } from '@/workspace/model/load-session.ts'

export function createComparisonLoads(ids: () => [string, string], connect: () => Promise<LoadClient>) {
  // Why: ownership follows the trace id, so swapping preserves both views and replacing a side cancels only its stream.
  const loads = createMemo(
    mapArray(ids, traceId => {
      const [started, setStarted] = createSignal(false)
      const load = createMemo(() => (started() ? createSessionLoad(traceId, connect) : undefined))
      const state = () => load()?.state()
      const session = () => {
        const current = state()
        return current?.status === 'ready' ? current.session : undefined
      }
      return { traceId, state, session, start: () => setStarted(true), retry: () => setStarted(false) }
    }),
  )

  // Why: a second load-trace on the same connection supersedes the first, even for a different trace id.
  createEffect(() => {
    const sides = loads()
    if (!sides.some(side => side.state()?.status === 'loading')) {
      sides.find(side => !side.state())?.start()
    }
  })

  return { a: () => loads()[0]!, b: () => loads()[1]! }
}

export type ComparisonLoad = ReturnType<ReturnType<typeof createComparisonLoads>['a']>
