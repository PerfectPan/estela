import {
  LOAD_PROGRESS_CHANNEL,
  NAMESPACE,
  type EstelaRpcFunctions,
  type LoadProgress,
  type TraceFollowEvent
} from "@rivus/estela-core";
import type {} from "devframe";
import { connectDevframe, type DevframeRpcClient, type DevframeScopedClientContext } from "devframe/client";
import { createSignal } from "solid-js";
import type { SessionDriver } from "@/workspace/model/load-session.ts";

declare module "devframe" {
  interface DevframeRpcServerFunctions extends EstelaRpcFunctions {}
}

type ScopedClient = DevframeScopedClientContext<typeof NAMESPACE>;
let connecting: Promise<DevframeRpcClient> | undefined;
let trusted: Promise<DevframeRpcClient> | undefined;
const [lost, setLost] = createSignal(false);
let watching = false;

const devframeClient = (): Promise<DevframeRpcClient> => (connecting ??= connectDevframe());
const trustedClient = (): Promise<DevframeRpcClient> =>
  (trusted ??= devframeClient().then(async (client) => {
    if (client.transport !== "static" && !client.isTrusted) {
      await client.ensureTrusted(10 * 60_000).catch(() => false);
    }
    return client;
  }));
export const scopedClient = async (): Promise<ScopedClient> => (await trustedClient()).scope(NAMESPACE) as ScopedClient;

export async function bootLocation(): Promise<void> {
  const pending = new URLSearchParams(location.search).get("s");
  try {
    await trustedClient();
  } catch {
    // The screen renders and shows the connection error.
  }
  if (pending) {
    const url = new URL(location.href);
    url.searchParams.delete("s");
    url.hash = `#/s/${encodeURIComponent(pending)}`;
    history.replaceState(null, "", url.href);
  } else if (!location.hash.startsWith("#/")) {
    history.replaceState(null, "", `${location.pathname}${location.search}#/`);
  }
}

export function connectionLost(): boolean {
  if (!watching) {
    watching = true;
    void devframeClient()
      .then((client) => {
        if (client.transport === "static") {
          return;
        }
        const check = (s: string) => {
          if (s === "disconnected" || s === "error") {
            setLost(true);
          }
        };
        check(client.status);
        client.events.on("connection:status", check);
      })
      .catch(() => setLost(true));
  }
  return lost();
}

export async function connectSession(mode: "snapshot" | "live"): Promise<SessionDriver> {
  const [base, ctx] = await Promise.all([devframeClient(), scopedClient()]);
  return {
    get status() {
      return base.status;
    },
    onStatus: (fn) => base.events.on("connection:status", (s) => fn(s)),
    async open(traceId, onProgress, signal) {
      const started = await ctx.rpc.call("load-trace", { traceId });
      signal.throwIfAborted();
      let stream: (AsyncIterable<LoadProgress> & { cancel: () => void }) | undefined;
      const onAbort = () => stream?.cancel();
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        if (!started.cached) {
          stream = ctx.rpc.streaming.subscribe<LoadProgress>(LOAD_PROGRESS_CHANNEL, started.loadId);
          onProgress({ bytesRead: 0, totalBytes: started.totalBytes });
          void (async () => {
            for await (const chunk of stream) {
              if (signal.aborted) {
                break;
              }
              onProgress(chunk);
            }
          })().catch(() => {
            // Stream ends with load's error; `get-trace-view` reports it.
          });
        } else {
          onProgress({ bytesRead: started.totalBytes, totalBytes: started.totalBytes });
        }
        const view = await ctx.rpc.call("get-trace-view", { traceId });
        signal.throwIfAborted();
        return view;
      } finally {
        signal.removeEventListener("abort", onAbort);
        stream?.cancel();
      }
    },
    event: (traceId, id, revision) =>
      ctx.rpc.call("get-event", revision === undefined ? { traceId, id } : { traceId, id, revision }),
    follow:
      mode === "live"
        ? {
            kind: "stream",
            start: (traceId) => ctx.rpc.call("follow-trace", { traceId }),
            subscribe: (channel, id) => ctx.rpc.streaming.subscribe<TraceFollowEvent>(channel, id),
            view: (traceId) => ctx.rpc.call("get-trace-view", { traceId })
          }
        : { kind: "none" },
    bindRevision: true
  };
}
