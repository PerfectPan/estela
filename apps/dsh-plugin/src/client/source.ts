import { NoLogError, StaleError, type WorkspaceSource } from "@rivus/estela-web/embed";
import { CHANNEL } from "../contract/channel.ts";
import * as vc from "../contract/view-codec.ts";
import { createSessionFollower, type SessionFollowerOptions } from "./follow.ts";
import type { ClientRpc, ClientRpcFailure, ClientRpcResult, ClientSessions } from "./types.ts";

/** @internal */
export function mapChannelFailure(failure: ClientRpcFailure): Error {
  const msg = failure.message || failure.code;
  return failure.code === "estela/no-log"
    ? new NoLogError(msg)
    : failure.code === "estela/stale"
      ? new StaleError(msg)
      : new Error(msg);
}

function unwrapResult<T>(result: ClientRpcResult<T>): T {
  if (!result.ok) {
    throw mapChannelFailure(result.error);
  }
  return result.value;
}

function downloadHtmlFile(filename: string, html: string): void {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  link.style.display = "none";
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

export function createEstelaSource(
  rpc: ClientRpc,
  sessionId: string,
  sessions?: ClientSessions,
  followOptions?: SessionFollowerOptions
): WorkspaceSource {
  const follower = createSessionFollower(sessions, sessionId, followOptions);

  async function fetchView<T>(
    sinceTraceId: string | undefined,
    decode: (p: unknown) => Promise<T>
  ): Promise<T | undefined> {
    const startedAt = Date.now();
    follower?.beginRefresh();
    const state = { noted: false };
    const note = (changed: boolean): void => {
      if (!state.noted) {
        state.noted = true;
        follower?.noteRefresh(Date.now() - startedAt, changed);
      }
    };
    try {
      for (let attempt = 0; ; attempt += 1) {
        const openedRes = await rpc.call(CHANNEL, "session/open", { sessionId });
        if (!openedRes.ok) {
          if (openedRes.error.code === "estela/no-log") {
            note(false);
          }
          throw mapChannelFailure(openedRes.error);
        }
        const { traceId } = openedRes.value;
        if (sinceTraceId !== undefined && traceId === sinceTraceId) {
          note(false);
          return undefined;
        }
        const payload = sinceTraceId === undefined ? { traceId } : { traceId, sinceTraceId };
        const view = await rpc.call(CHANNEL, "trace/view", payload);
        if (view.ok) {
          const decoded = await decode(view.value);
          note(true);
          return decoded;
        }
        if (view.error.code === "estela/stale" && attempt < 3) {
          continue;
        }
        throw mapChannelFailure(view.error);
      }
    } finally {
      if (!state.noted) {
        follower?.cancelRefresh();
      }
    }
  }

  return {
    open: async () => (await fetchView(undefined, vc.decodeTraceView))!,
    refresh: (current) => fetchView(current.traceId, vc.decodeTraceViewOrDelta),
    event: async (traceId, id) =>
      vc.decodeEventDetail(unwrapResult(await rpc.call(CHANNEL, "trace/event", { traceId, id }))),
    async exportReport(traceId, locale) {
      const { html, ...meta } = vc.decodeReportExport(
        unwrapResult(await rpc.call(CHANNEL, "trace/report", { traceId, locale }))
      );
      downloadHtmlFile(meta.filename, html);
      return meta;
    },
    ...(follower ? { subscribe: (onUpdate: () => void) => follower.subscribe(onUpdate) } : {})
  };
}
