import type { RpcStreamingChannel, RpcStreamingChannelOptions } from 'devframe'
import type { TraceViewAppend } from '../trace/view-delta.ts'
import type { RpcSessionContext } from './stream-lifecycle.ts'
import { createDefineWrapperWithContext } from 'devframe/rpc'
import * as z from 'zod/mini'
import { parseInput } from './parse-input.ts'
import { bindStreamLifecycle, ownerOf } from './stream-lifecycle.ts'

/** Streaming channel for live session follow updates (bare name; DevFrame prefixes the namespace). */
export const TRACE_FOLLOW_CHANNEL = 'trace-follow'

/** Events streamed over `trace-follow`: bounded tail-append deltas, full-reload signals, and status. */
export type TraceFollowEvent =
  | { kind: 'watching'; revision: number; updatedAt: number }
  | { kind: 'append'; revision: number; updatedAt: number; delta: TraceViewAppend }
  | { kind: 'reset'; revision: number; updatedAt: number }
  | { kind: 'error'; revision: number; updatedAt: number; reason: string }

export interface FollowTraceResult {
  /** Stream id on the `trace-follow` channel. */
  followId: string
  revision: number
}

/** One subscriber's live watch handle; releasing the last handle stops watching the session's files. */
export interface TraceFollowHandle {
  readonly revision: number
  onEvent: (listener: (event: TraceFollowEvent) => void) => () => void
  release: () => void
}

/** Host-provided file watcher that backs `follow-trace` without pulling `node:*` into `@rivus/estela-rpc`. */
export interface TraceFollowSource {
  follow: (traceId: string) => Promise<TraceFollowHandle>
}

interface TraceFollowChannel {
  start: RpcStreamingChannel<TraceFollowEvent>['start']
}

/** The context slice `follow-trace` reads: the calling connection and the `trace-follow` channel. */
export interface FollowRpcContext extends RpcSessionContext {
  rpc: RpcSessionContext['rpc'] & {
    streaming: { create: (name: string, opts?: RpcStreamingChannelOptions) => TraceFollowChannel }
  }
}

const defineFollowFunction = createDefineWrapperWithContext<FollowRpcContext>()
const FOLLOW_TRACE_ID = 'follow-trace needs a trace id'
const followTraceInput = z.object({ traceId: z.string({ error: FOLLOW_TRACE_ID }) }, { error: FOLLOW_TRACE_ID })

/**
 * `follow-trace` attaches a live watcher to `traceId` and returns a stream id on `trace-follow`.
 * Browser contract: subscribe to `trace-follow` with `followId` within `SUBSCRIBE_GRACE_MS`.
 * Cancelling the subscription, disconnecting, or never subscribing releases the watch handle.
 */
export function createFollowTrace(followSource: TraceFollowSource | undefined) {
  return defineFollowFunction({
    name: 'follow-trace',
    type: 'action',
    jsonSerializable: true,
    setup: (ctx: FollowRpcContext) => {
      let channel: TraceFollowChannel | undefined
      const followChannel = (): TraceFollowChannel => {
        channel ??= ctx.rpc.streaming.create(`estela:${TRACE_FOLLOW_CHANNEL}`, { replayWindow: 1 })
        return channel
      }
      return {
        handler: async (input: { traceId: string }): Promise<FollowTraceResult> => {
          const { traceId } = parseInput(followTraceInput, input)
          if (!followSource) {
            throw new Error('live follow is not available on this server')
          }
          const owner = ownerOf(ctx)
          const handle = await followSource.follow(traceId)
          const sink = followChannel().start()
          sink.write({ kind: 'watching', revision: handle.revision, updatedAt: Date.now() })
          const off = handle.onEvent(event => {
            if (!sink.closed) {
              sink.write(event)
            }
          })
          bindStreamLifecycle(owner, sink, () => {
            off()
            handle.release()
          })
          return { followId: sink.id, revision: handle.revision }
        },
      }
    },
  })
}
