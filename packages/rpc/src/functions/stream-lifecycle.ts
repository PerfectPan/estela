export interface RpcSessionContext {
  rpc: {
    getCurrentRpcSession: () => { meta: { subscribedStreams?: Set<string> } } | undefined
  }
}

/**
 * A connection that opens a streaming RPC (`load-trace`, `follow-trace`) must subscribe to
 * the returned stream within this time. DevFrame has no public connection-close hook, and
 * only a subscribed stream is aborted on disconnect, so an unsubscribed hold is released
 * after this grace period.
 *
 * Limitation: DevFrame does not expose a stream's subscribers (the channel's
 * `get(id)` returns only the sink), so the check reads the calling
 * connection's `subscribedStreams`. A closed DevFrame client never reconnects,
 * by design: when the socket drops, the browser shows "lost the connection"
 * and a reload, whose new `load-trace` joins the running load or gets the
 * cached trace.
 */
export const SUBSCRIBE_GRACE_MS = 5000

function subscribed(meta: { subscribedStreams?: Set<string> } | undefined, id: string): boolean {
  // DevFrame keys these as `<channel>\x1F<id>`.
  for (const key of meta?.subscribedStreams ?? []) {
    if (key.endsWith(`\x1F${id}`)) {
      return true
    }
  }
  return false
}

/**
 * The calling browser connection, or `undefined` outside a WebSocket/SSE call
 * (MCP and in-process calls, where DevFrame throws DF0007 instead).
 */
export function ownerOf(ctx: RpcSessionContext): { subscribedStreams?: Set<string> } | undefined {
  try {
    return ctx.rpc.getCurrentRpcSession()?.meta
  } catch {
    return undefined
  }
}

/** Abort a streaming sink if unsubscribed within `SUBSCRIBE_GRACE_MS` and run `onAbort` once it aborts. */
export function bindStreamLifecycle(
  owner: { subscribedStreams?: Set<string> } | undefined,
  sink: { id: string; signal: AbortSignal; abort: (reason?: string) => void },
  onAbort: () => void,
): void {
  const grace = setTimeout(() => {
    if (!subscribed(owner, sink.id)) {
      sink.abort('not subscribed')
    }
  }, SUBSCRIBE_GRACE_MS)
  grace.unref()
  sink.signal.addEventListener(
    'abort',
    () => {
      clearTimeout(grace)
      onAbort()
    },
    { once: true },
  )
}
