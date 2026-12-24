import type { FollowTraceResult, TraceFollowEvent } from "@rivus/estela-core";
import type { RpcStreamingChannel, RpcStreamingChannelOptions } from "devframe";
import { TRACE_FOLLOW_CHANNEL } from "@rivus/estela-core";
import { createDefineWrapperWithContext } from "devframe/rpc";
import * as z from "zod/mini";
import { bindStreamLifecycle, ownerOf, parseInput, type RpcSessionContext } from "./trace-view.ts";

export type TraceFollowHandle = {
  readonly revision: number;
  onEvent: (listener: (event: TraceFollowEvent) => void) => () => void;
  release: () => void;
};
export type TraceFollowSource = { follow: (traceId: string) => Promise<TraceFollowHandle> };
type TraceFollowChannel = { start: RpcStreamingChannel<TraceFollowEvent>["start"] };
export type FollowRpcContext = RpcSessionContext & {
  rpc: RpcSessionContext["rpc"] & {
    streaming: { create: (name: string, opts?: RpcStreamingChannelOptions) => TraceFollowChannel };
  };
};

const defineFollow = createDefineWrapperWithContext<FollowRpcContext>();
const FOLLOW_TRACE_ID = "follow-trace needs a trace id";
const followTraceInput = z.object({ traceId: z.string({ error: FOLLOW_TRACE_ID }) }, { error: FOLLOW_TRACE_ID });

export function createFollowTrace(followSource: TraceFollowSource | undefined) {
  return defineFollow({
    name: "follow-trace",
    type: "action",
    jsonSerializable: true,
    setup: (ctx: FollowRpcContext) => {
      let channel: TraceFollowChannel | undefined;
      return {
        handler: async (input: { traceId: string }): Promise<FollowTraceResult> => {
          const { traceId } = parseInput(followTraceInput, input);
          if (!followSource) {
            throw new Error("live follow is not available on this server");
          }
          const [owner, handle] = [ownerOf(ctx), await followSource.follow(traceId)];
          channel ??= ctx.rpc.streaming.create(`estela:${TRACE_FOLLOW_CHANNEL}`, { replayWindow: 1 });
          const sink = channel.start();
          sink.write({ kind: "watching", revision: handle.revision, updatedAt: Date.now() });
          const off = handle.onEvent((event) => {
            if (!sink.closed) {
              sink.write(event);
            }
          });
          bindStreamLifecycle(owner, sink, () => {
            off();
            handle.release();
          });
          return { followId: sink.id, revision: handle.revision };
        }
      };
    }
  });
}
