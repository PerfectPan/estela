import type { EventDetail, LoadProgress, LoadTraceResult, TraceStore, TraceViewResult } from "@rivus/estela-core";
import type { ReconstructResult } from "@rivus/estela-kernel";
import type { RpcStreamingChannel, RpcStreamingChannelOptions } from "devframe";
import { CURRENT_TRACE_ID, LOAD_PROGRESS_CHANNEL } from "@rivus/estela-core";
import { createDefineWrapperWithContext } from "devframe/rpc";
import * as z from "zod/mini";

/** @internal */
export const SUBSCRIBE_GRACE_MS = 5000;
const PROGRESS_INTERVAL_MS = 100;

export type RpcSessionContext = {
  rpc: { getCurrentRpcSession: () => { meta: { subscribedStreams?: Set<string> } } | undefined };
};
export function parseInput<T extends z.ZodMiniType>(
  schema: T,
  input: unknown,
  ErrorType: new (m: string) => Error = TypeError
): z.output<T> {
  const parsed = z.safeParse(schema, input);
  if (!parsed.success) {
    throw new ErrorType(parsed.error.issues[0]?.message ?? "invalid input");
  }
  return parsed.data;
}
export function ownerOf(ctx: RpcSessionContext): { subscribedStreams?: Set<string> } | undefined {
  try {
    return ctx.rpc.getCurrentRpcSession()?.meta;
  } catch {
    return undefined;
  }
}
export function bindStreamLifecycle(
  owner: { subscribedStreams?: Set<string> } | undefined,
  sink: { id: string; signal: AbortSignal; abort: (reason?: string) => void },
  onAbort: () => void
): void {
  const grace = setTimeout(() => {
    // DevFrame keys subscribedStreams as `<channel>\x1F<id>`.
    if (![...(owner?.subscribedStreams ?? [])].some((k) => k.endsWith(`\x1F${sink.id}`))) {
      sink.abort("not subscribed");
    }
  }, SUBSCRIBE_GRACE_MS);
  grace.unref();
  sink.signal.addEventListener(
    "abort",
    () => {
      clearTimeout(grace);
      onAbort();
    },
    { once: true }
  );
}

type LoadProgressChannel = { start: RpcStreamingChannel<LoadProgress>["start"] };
export type TraceRpcContext = RpcSessionContext & {
  rpc: RpcSessionContext["rpc"] & {
    streaming: { create: (name: string, opts?: RpcStreamingChannelOptions) => LoadProgressChannel };
  };
};

const defineTrace = createDefineWrapperWithContext<TraceRpcContext>();
const traceIdSchema = (error: string) => z.object({ traceId: z.string({ error }) }, { error });
const loadTraceInput = traceIdSchema("load-trace needs a trace id");
const traceViewInput = traceIdSchema("get-trace-view needs a trace id");
const EVENT_REVISION = "get-event: revision must be a positive integer";
const eventInput = z.object(
  {
    traceId: z.string({ error: "get-event needs a trace id" }),
    id: z.string({ error: "get-event needs an event id" }),
    revision: z.optional(z.int({ error: EVENT_REVISION }).check(z.minimum(1, { error: EVENT_REVISION })))
  },
  { error: "get-event needs a trace id and an event id" }
);
const reconstructInput = z.object(
  {
    traceId: z.nullish(
      z.string({ error: "reconstruct: traceId must be a string; leave it out for the current session" })
    ),
    eventId: z.string({ error: "reconstruct needs an event id" })
  },
  { error: "reconstruct needs an event id" }
);

export function createTraceFunctions(store: TraceStore) {
  const loadTrace = defineTrace({
    name: "load-trace",
    type: "action",
    jsonSerializable: true,
    setup: (ctx: TraceRpcContext) => {
      let channel: LoadProgressChannel | undefined;
      return {
        handler: async (input: { traceId: string }): Promise<LoadTraceResult> => {
          const { traceId } = parseInput(loadTraceInput, input);
          const owner = ownerOf(ctx);
          const handle = await store.open(traceId, owner);
          if (handle.cached) {
            return { cached: true, totalBytes: handle.totalBytes };
          }
          channel ??= ctx.rpc.streaming.create(`estela:${LOAD_PROGRESS_CHANNEL}`, { replayWindow: 1 });
          const sink = channel.start();
          const first = handle.progress();
          sink.write(first);
          let last = Date.now();
          const off = handle.onProgress((progress) => {
            const now = Date.now();
            if (now - last >= PROGRESS_INTERVAL_MS) {
              last = now;
              sink.write(progress);
            }
          });
          bindStreamLifecycle(owner, sink, () => {
            off();
            handle.release();
          });
          handle.done.then(
            () => {
              off();
              if (!sink.closed) {
                sink.write(handle.progress());
                sink.close();
              }
            },
            (error: unknown) => {
              off();
              sink.error(error);
            }
          );
          return { cached: false, loadId: sink.id, totalBytes: first.totalBytes };
        }
      };
    }
  });
  const getTraceView = defineTrace({
    name: "get-trace-view",
    type: "query",
    jsonSerializable: true,
    setup: (ctx: TraceRpcContext) => ({
      handler: async (input: { traceId: string }): Promise<TraceViewResult> =>
        store.view(parseInput(traceViewInput, input).traceId, ownerOf(ctx))
    })
  });
  const getEvent = defineTrace({
    name: "get-event",
    type: "query",
    jsonSerializable: true,
    setup: (ctx: TraceRpcContext) => ({
      handler: async (input: { traceId: string; id: string; revision?: number }): Promise<EventDetail> => {
        const { traceId, id, revision } = parseInput(eventInput, input);
        return store.event(traceId, id, { owner: ownerOf(ctx), revision });
      }
    })
  });
  const reconstructAt = defineTrace({
    name: "reconstruct",
    type: "query",
    jsonSerializable: true,
    setup: () => ({
      handler: async (input: { traceId?: string; eventId: string }): Promise<ReconstructResult> => {
        const { traceId, eventId } = parseInput(reconstructInput, input);
        return store.reconstruct(traceId ?? CURRENT_TRACE_ID, eventId);
      }
    })
  });
  return { loadTrace, getTraceView, getEvent, reconstructAt };
}
