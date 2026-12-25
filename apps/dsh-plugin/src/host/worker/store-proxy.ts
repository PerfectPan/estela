import { Worker } from "node:worker_threads";
import { LoadCancelledError, type ReportLocale, type ResolvedSession } from "@rivus/estela-core";
import * as z from "zod/mini";
import type { ReportExportPayload } from "../../contract/channel.ts";
import type { EventDetailPayload } from "../../contract/view-codec.ts";
import * as P from "./protocol.ts";

export interface WorkerPluginStore extends P.PluginStore {
  dispose(): Promise<void>;
  isRunning(): boolean;
}

type PendingCall =
  | { readonly kind: "view"; readonly resolve: (v: P.LoadedView) => void; readonly reject: (e: Error) => void }
  | { readonly kind: "event"; readonly resolve: (v: EventDetailPayload) => void; readonly reject: (e: Error) => void }
  | { readonly kind: "report"; readonly resolve: (v: ReportExportPayload) => void; readonly reject: (e: Error) => void }
  | { readonly kind: "has-cache"; readonly resolve: (v: boolean) => void; readonly reject: (e: Error) => void }
  | { readonly kind: "cancelled" };

const namedError = (name: string, message: string): Error => Object.assign(new Error(message), { name });
const readError = (): Error => new Error("the session could not be read");
const closedError = (): Error => namedError("LoadCancelledError", "the worker is closed");

/** Runs `TraceStore` off dsh's event loop in a lazily spawned worker thread with crash recovery. */
export function createWorkerPluginStore(options: {
  readonly entryUrl: string | URL;
  readonly redacts: boolean;
  readonly home?: string;
  readonly resolve: (traceId: string) => ResolvedSession | undefined;
}): WorkerPluginStore {
  let disposed = false;
  let disposePromise: Promise<void> | undefined;
  let worker: Worker | undefined;
  let nextReqId = 1;
  let cachedKeys: string[] = [];
  const pending = new Map<number, PendingCall>();

  const syncRef = (): void => {
    if (pending.size > 0) {
      worker?.ref();
    } else {
      worker?.unref();
    }
  };

  function failAllPending(error: Error): void {
    const entries = [...pending.values()];
    pending.clear();
    cachedKeys = [];
    for (const e of entries) {
      if (e.kind !== "cancelled") {
        e.reject(error);
      }
    }
  }

  function failWorker(created: Worker, error: Error, terminate = false): void {
    if (worker !== created) {
      return;
    }
    worker = undefined;
    failAllPending(error);
    if (terminate) {
      void created.terminate().catch(() => {});
    }
  }

  function handleMessage(created: Worker, msg: P.WorkerResponse): void {
    const call = pending.get(msg.reqId);
    if (!call) {
      failWorker(created, readError(), true);
      return;
    }
    cachedKeys = msg.cachedKeys;
    pending.delete(msg.reqId);
    syncRef();
    if (call.kind === "cancelled") {
      return;
    }
    if (msg.type === "error") {
      call.reject(namedError(msg.name, msg.message));
    } else if (msg.type === "view-ok" && call.kind === "view") {
      const extra = {
        ...(msg.watchedFiles ? { watchedFiles: msg.watchedFiles } : {}),
        ...(msg.unavailableLanes ? { unavailableLanes: msg.unavailableLanes } : {})
      };
      call.resolve({ value: msg.value, ...extra });
    } else if (msg.type === "event-ok" && call.kind === "event") {
      call.resolve(msg.value);
    } else if (msg.type === "report-ok" && call.kind === "report") {
      call.resolve(msg.value);
    } else if (msg.type === "has-cache-ok" && call.kind === "has-cache") {
      call.resolve(msg.cached);
    } else {
      pending.set(msg.reqId, call);
      failWorker(created, readError(), true);
    }
  }

  function ensureWorker(): Worker {
    if (disposed) {
      throw closedError();
    }
    if (worker) {
      return worker;
    }
    const workerData: P.WorkerBootstrap = { marker: P.WORKER_MARKER, redacts: options.redacts };
    if (options.home !== undefined) {
      workerData.home = options.home;
    }
    const created = new Worker(new URL(options.entryUrl), { workerData });
    worker = created;
    created.on("message", (raw: unknown) => {
      if (worker !== created) {
        return;
      }
      const parsed = z.safeParse(P.workerResponseSchema, raw);
      if (!parsed.success) {
        failWorker(created, readError(), true);
      } else {
        handleMessage(created, parsed.data);
      }
    });
    created.on("error", () => failWorker(created, readError()));
    created.on("exit", () => failWorker(created, disposed ? closedError() : readError()));
    syncRef();
    return created;
  }

  const post = (active: Worker, req: P.WorkerRequest): void => (active.postMessage(req), syncRef());
  const requireSession = (traceId: string) => {
    const found = options.resolve(traceId);
    if (!found) {
      throw new Error(`unknown trace id: ${traceId}`);
    }
    return P.cloneResolvedSession(found);
  };
  const send = <T>(
    active: Worker,
    build: (reqId: number, resolve: (v: T) => void, reject: (e: Error) => void) => [PendingCall, P.WorkerRequest]
  ): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const reqId = nextReqId++;
      const [call, req] = build(reqId, resolve, reject);
      pending.set(reqId, call);
      post(active, req);
    });

  return {
    cachedKeys: () => [...cachedKeys],
    isRunning: () => worker !== undefined,
    isCached: async (key) =>
      cachedKeys.includes(key)
        ? true
        : !worker || disposed
          ? false
          : send<boolean>(worker, (reqId, resolve, reject) => [
              { kind: "has-cache", resolve, reject },
              { type: "has-cache", reqId, key }
            ]).catch(() => false),

    async loadView(traceId: string, opts?: P.LoadViewOptions): Promise<P.LoadedView> {
      const signal = opts?.signal;
      if (signal?.aborted) {
        throw new LoadCancelledError(traceId);
      }
      const [session, active] = [requireSession(traceId), ensureWorker()];
      return send<P.LoadedView>(active, (reqId, resolve, reject) => {
        const onAbort = (): void => {
          signal?.removeEventListener("abort", onAbort);
          if (pending.has(reqId)) {
            pending.set(reqId, { kind: "cancelled" });
            if (worker === active && !disposed) {
              post(active, { type: "cancel", reqId });
            }
          }
          reject(new LoadCancelledError(traceId));
        };
        const wrap =
          <A>(fn: (a: A) => void) =>
          (a: A) => (signal?.removeEventListener("abort", onAbort), fn(a));
        signal?.addEventListener("abort", onAbort, { once: true });
        const since = opts?.sinceTraceId ? { sinceTraceId: opts.sinceTraceId } : {};
        return [
          { kind: "view", resolve: wrap(resolve), reject: wrap(reject) },
          { type: "view", reqId, traceId, session, ...since }
        ];
      });
    },

    event: (traceId, id) => {
      const session = requireSession(traceId);
      return send<EventDetailPayload>(ensureWorker(), (reqId, resolve, reject) => [
        { kind: "event", resolve, reject },
        { type: "event", reqId, traceId, id, session }
      ]);
    },

    report: (traceId, locale: ReportLocale | undefined, templateHtml) => {
      const session = requireSession(traceId);
      return send<ReportExportPayload>(ensureWorker(), (reqId, resolve, reject) => [
        { kind: "report", resolve, reject },
        { type: "report", reqId, traceId, ...(locale ? { locale } : {}), templateHtml, session }
      ]);
    },

    dispose(): Promise<void> {
      if (!disposePromise) {
        disposed = true;
        const active = worker;
        worker = undefined;
        failAllPending(closedError());
        disposePromise = active ? active.terminate().then(() => undefined) : Promise.resolve();
      }
      return disposePromise;
    }
  };
}
