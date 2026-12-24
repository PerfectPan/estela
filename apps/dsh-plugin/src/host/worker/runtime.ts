import { Buffer } from "node:buffer";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { gzipSync } from "node:zlib";
import {
  LoadCancelledError,
  SnapshotChangedError,
  stampsMatch,
  type EventDetail,
  type ResolvedSession,
  type TraceViewAppend,
  type TraceViewResult
} from "@rivus/estela-core";
import { createEstelaCore } from "@rivus/estela-server/core";
import * as z from "zod/mini";
import type { EventDetailPayload, TraceViewPayload } from "../../contract/view-codec.ts";
import { buildReportPayload, loadViewFromCore } from "../mount.ts";
import { workerBootstrapSchema, workerRequestSchema, type WorkerBootstrap, type WorkerResponse } from "./protocol.ts";

const MAX_WORKER_SESSIONS = 32;

function tryGzip(value: unknown, overhead: number): string | undefined {
  const raw = Buffer.from(JSON.stringify(value), "utf8");
  const data = gzipSync(raw, { level: 1 }).toString("base64");
  return data.length + overhead <= raw.byteLength ? data : undefined;
}

function runWorker(bootstrap: WorkerBootstrap): void {
  if (!parentPort) {
    return;
  }
  const port = parentPort;
  const sessions = new Map<string, ResolvedSession>();
  const pinCounts = new Map<string, number>();
  const activeViews = new Map<number, AbortController>();
  const inFlight = new Map<string, Set<Promise<void>>>();
  const encodedViews = new WeakMap<object, { readonly traceId: string; readonly encoded: TraceViewPayload }>();
  const platform =
    bootstrap.home === undefined
      ? undefined
      : { ...createEstelaCore({ redacts: bootstrap.redacts }).platform, home: bootstrap.home };
  const core = createEstelaCore({
    ...(platform ? { platform } : {}),
    redacts: bootstrap.redacts,
    resolve: (id) => sessions.get(id)
  });

  function encodeView(view: TraceViewResult | TraceViewAppend): TraceViewPayload {
    const cached = view.kind === "full" ? encodedViews.get(view.trace) : undefined;
    if (cached?.traceId === view.traceId) {
      return cached.encoded;
    }
    const data = tryGzip(view, 48);
    const encoded: TraceViewPayload = data ? { encoding: "gzip-base64", data } : view;
    if (view.kind === "full") {
      encodedViews.set(view.trace, { traceId: view.traceId, encoded });
    }
    return encoded;
  }

  function encodeEvent(ev: EventDetail): EventDetailPayload {
    const unavail = ev.originalStatus === "unavailable";
    const data = tryGzip(ev, unavail ? 76 : 48);
    return data ? { encoding: "gzip-base64", data, ...(unavail ? { originalUnavailable: true as const } : {}) } : ev;
  }

  const prune = (): void => {
    for (const key of sessions.keys()) {
      if (sessions.size <= MAX_WORKER_SESSIONS) {
        break;
      }
      if (!pinCounts.has(key)) {
        sessions.delete(key);
      }
    }
  };
  const reply = (msg: WorkerResponse): void => port.postMessage(msg);
  const replyErr = (reqId: number, e: unknown): void =>
    reply({
      type: "error",
      reqId,
      name: e instanceof Error ? e.name : "Error",
      message: e instanceof Error ? e.message : String(e),
      cachedKeys: core.store.cachedKeys()
    });

  async function runPinned(
    reqId: number,
    traceId: string,
    session: ResolvedSession,
    run: () => Promise<WorkerResponse>
  ) {
    pinCounts.set(traceId, (pinCounts.get(traceId) ?? 0) + 1);
    sessions.delete(traceId);
    sessions.set(traceId, session);
    prune();
    try {
      const cold = session.expect && !core.store.cachedKeys().includes(session.key) && !inFlight.get(session.key)?.size;
      if (cold && !(await stampsMatch(core.platform.fs, session.target.path, session.expect!))) {
        throw new SnapshotChangedError(traceId);
      }
      reply(await run());
    } catch (error) {
      replyErr(reqId, error);
    } finally {
      const next = (pinCounts.get(traceId) ?? 1) - 1;
      if (next <= 0) {
        pinCounts.delete(traceId);
        prune();
      } else {
        pinCounts.set(traceId, next);
      }
    }
  }

  port.on("message", (raw: unknown) => {
    const parsed = z.safeParse(workerRequestSchema, raw);
    if (!parsed.success) {
      return;
    }
    const req = parsed.data;
    switch (req.type) {
      case "view": {
        const key = req.session.key;
        const active = inFlight.get(key) ?? new Set<Promise<void>>();
        inFlight.set(key, active);
        const ac = new AbortController();
        activeViews.set(req.reqId, ac);
        const task = runPinned(req.reqId, req.traceId, req.session, async () => {
          const opts = { ...(req.sinceTraceId ? { sinceTraceId: req.sinceTraceId } : {}), signal: ac.signal };
          const { value, ...watched } = await loadViewFromCore(core, req.traceId, opts);
          const encoded = encodeView(value);
          if (ac.signal.aborted) {
            throw new LoadCancelledError(req.traceId);
          }
          return { type: "view-ok", reqId: req.reqId, value: encoded, ...watched, cachedKeys: core.store.cachedKeys() };
        }).finally(() => {
          activeViews.delete(req.reqId);
          active.delete(task);
          if (active.size === 0) {
            inFlight.delete(key);
          }
        });
        active.add(task);
        break;
      }
      case "cancel":
        activeViews.get(req.reqId)?.abort();
        break;
      case "event":
        void runPinned(req.reqId, req.traceId, req.session, async () => {
          const value = encodeEvent(await core.store.event(req.traceId, req.id));
          return { type: "event-ok", reqId: req.reqId, value, cachedKeys: core.store.cachedKeys() };
        });
        break;
      case "report":
        void runPinned(req.reqId, req.traceId, req.session, async () => {
          const value = await buildReportPayload(core, req.traceId, req.locale, req.templateHtml);
          return { type: "report-ok", reqId: req.reqId, value, cachedKeys: core.store.cachedKeys() };
        });
        break;
      case "has-cache":
        void (async () => {
          try {
            const active = inFlight.get(req.key);
            if (!core.store.cachedKeys().includes(req.key) && active?.size) {
              await Promise.allSettled(active);
            }
            const keys = core.store.cachedKeys();
            reply({ type: "has-cache-ok", reqId: req.reqId, cached: keys.includes(req.key), cachedKeys: keys });
          } catch (error) {
            replyErr(req.reqId, error);
          }
        })();
        break;
    }
  });
}

export function startWorkerIfRequested(): boolean {
  const parsed = isMainThread ? undefined : z.safeParse(workerBootstrapSchema, workerData);
  if (!parsed?.success) {
    return false;
  }
  runWorker(parsed.data);
  return true;
}
