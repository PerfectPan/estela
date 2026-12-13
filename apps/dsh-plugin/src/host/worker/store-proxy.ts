import { Worker } from 'node:worker_threads'
import type { LoadHandle, ReportLocale, ResolvedSession } from '@rivus/estela-core'
import * as z from 'zod/mini'
import type { ReportExportPayload } from '../../contract/channel.ts'
import type { EventDetailPayload, TraceViewPayload } from '../../contract/view-codec.ts'
import {
  cloneResolvedSession,
  WORKER_MARKER,
  workerResponseSchema,
  type ClonedResolvedSession,
  type HostTraceStore,
  type WorkerBootstrap,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol.ts'

export interface WorkerTraceStoreOptions {
  readonly entryUrl: string | URL
  readonly redacts: boolean
  readonly home?: string
  readonly resolve: (traceId: string) => ResolvedSession | undefined
}

export interface WorkerTraceStore extends HostTraceStore {
  /** Terminates the worker thread (if running) and prevents any future spawn. */
  dispose(): Promise<void>
  /** Whether a worker thread is currently live; exposed for lifecycle tests. */
  isRunning(): boolean
}

type PendingCall =
  | {
      readonly kind: 'open'
      readonly traceId: string
      readonly sinceTraceId?: string
      readonly resolve: () => void
      readonly reject: (error: Error) => void
    }
  | {
      readonly kind: 'view'
      readonly traceId: string
      readonly resolve: (value: TraceViewPayload) => void
      readonly reject: (error: Error) => void
    }
  | {
      readonly kind: 'event'
      readonly resolve: (value: EventDetailPayload) => void
      readonly reject: (error: Error) => void
    }
  | {
      readonly kind: 'report'
      readonly resolve: (value: ReportExportPayload) => void
      readonly reject: (error: Error) => void
    }
  | { readonly kind: 'has-cache'; readonly resolve: (value: boolean) => void; readonly reject: (error: Error) => void }

function namedError(name: string, message: string): Error {
  const error = new Error(message)
  error.name = name
  return error
}

/**
 * Runs `createEstelaCore`'s `TraceStore` off dsh's event loop in a lazily spawned `worker_threads`
 * worker. Spawns nothing until the first `open`/`view`/`event` call, syncs `cachedKeys()` on every
 * reply, recovers cleanly from an unexpected worker crash without throwing into dsh, and terminates
 * the thread on `dispose()`.
 */
export function createWorkerTraceStore(options: WorkerTraceStoreOptions): WorkerTraceStore {
  let disposed = false
  let disposePromise: Promise<void> | undefined
  let worker: Worker | undefined
  let nextReqId = 1
  let cachedKeys: string[] = []
  const pending = new Map<number, PendingCall>()
  const openHolds = new Set<number>()
  const prefetchedViews = new Map<
    number,
    { readonly traceId: string; readonly sinceTraceId?: string; readonly view: TraceViewPayload }
  >()
  const watchedInfoByTrace = new Map<
    string,
    { readonly files?: readonly string[]; readonly unavailableLanes?: readonly string[] }
  >()

  function rememberWatchedInfo(
    traceId: string,
    files: readonly string[] | undefined,
    unavailableLanes: readonly string[] | undefined,
  ): void {
    if (!files && !unavailableLanes) {
      return
    }
    watchedInfoByTrace.delete(traceId)
    watchedInfoByTrace.set(traceId, { files, unavailableLanes })
    while (watchedInfoByTrace.size > 32) {
      const oldest = watchedInfoByTrace.keys().next().value
      if (oldest === undefined) {
        break
      }
      watchedInfoByTrace.delete(oldest)
    }
  }

  function syncRef(): void {
    if (!worker) {
      return
    }
    if (pending.size > 0 || openHolds.size > 0) {
      worker.ref()
    } else {
      worker.unref()
    }
  }

  function failAllPending(error: Error): void {
    const entries = [...pending.values()]
    pending.clear()
    openHolds.clear()
    prefetchedViews.clear()
    watchedInfoByTrace.clear()
    cachedKeys = []
    for (const entry of entries) {
      entry.reject(error)
    }
  }

  function failProtocol(created: Worker): void {
    worker = undefined
    failAllPending(new Error('the session could not be read'))
    void created.terminate().catch(() => {})
  }

  function consumePrefetchedView(traceId: string, sinceTraceId?: string): TraceViewPayload | undefined {
    for (const [reqId, entry] of prefetchedViews) {
      if (entry.traceId === traceId && entry.sinceTraceId === sinceTraceId) {
        prefetchedViews.delete(reqId)
        return entry.view
      }
    }
    return undefined
  }

  function handleMessage(created: Worker, message: WorkerResponse): void {
    const call = pending.get(message.reqId)
    if (!call) {
      // Every live request (including released holds) stays in `pending` until its reply; an unknown id is a protocol fault.
      failProtocol(created)
      return
    }
    cachedKeys = message.cachedKeys
    pending.delete(message.reqId)

    if (message.type === 'error') {
      openHolds.delete(message.reqId)
      prefetchedViews.delete(message.reqId)
      syncRef()
      call.reject(namedError(message.name, message.message))
      return
    }
    syncRef()
    if (message.type === 'open-done' && call.kind === 'open') {
      rememberWatchedInfo(call.traceId, message.watchedFiles, message.unavailableLanes)
      if (message.view !== undefined && openHolds.has(message.reqId)) {
        prefetchedViews.set(message.reqId, {
          traceId: call.traceId,
          sinceTraceId: call.sinceTraceId,
          view: message.view,
        })
      }
      call.resolve()
      return
    }
    if (message.type === 'view-ok' && call.kind === 'view') {
      rememberWatchedInfo(call.traceId, message.watchedFiles, message.unavailableLanes)
      call.resolve(message.value)
      return
    }
    if (message.type === 'event-ok' && call.kind === 'event') {
      call.resolve(message.value)
      return
    }
    if (message.type === 'report-ok' && call.kind === 'report') {
      call.resolve(message.value)
      return
    }
    if (message.type === 'has-cache-ok' && call.kind === 'has-cache') {
      call.resolve(message.cached)
      return
    }
    // Re-add the mismatched call before failing the protocol so it rejects along with any other waiters.
    pending.set(message.reqId, call)
    failProtocol(created)
  }

  function ensureWorker(): Worker {
    if (disposed) {
      throw namedError('LoadCancelledError', 'the worker is closed')
    }
    if (worker) {
      return worker
    }
    const bootstrap: WorkerBootstrap = {
      marker: WORKER_MARKER,
      redacts: options.redacts,
      ...(options.home === undefined ? {} : { home: options.home }),
    }
    const created = new Worker(new URL(options.entryUrl), { workerData: bootstrap })
    worker = created
    created.on('message', (raw: unknown) => {
      if (worker !== created) {
        return
      }
      const parsed = z.safeParse(workerResponseSchema, raw)
      if (!parsed.success) {
        failProtocol(created)
        return
      }
      handleMessage(created, parsed.data)
    })
    created.on('error', () => {
      if (worker !== created) {
        return
      }
      worker = undefined
      failAllPending(new Error('the session could not be read'))
    })
    created.on('exit', () => {
      if (worker !== created) {
        return
      }
      worker = undefined
      failAllPending(
        disposed
          ? namedError('LoadCancelledError', 'the worker is closed')
          : new Error('the session could not be read'),
      )
    })
    syncRef()
    return created
  }

  function post(active: Worker, req: WorkerRequest): void {
    active.postMessage(req)
    syncRef()
  }

  function requireSession(traceId: string): ClonedResolvedSession {
    const found = options.resolve(traceId)
    if (!found) {
      throw new Error(`unknown trace id: ${traceId}`)
    }
    return cloneResolvedSession(found)
  }

  async function openTrace(traceId: string, sinceTraceId?: string): Promise<LoadHandle> {
    const session = requireSession(traceId)
    const active = ensureWorker()
    const reqId = nextReqId++
    const wasCached = cachedKeys.includes(session.key)
    let released = false

    const done = new Promise<void>((resolve, reject) => {
      pending.set(reqId, { kind: 'open', traceId, sinceTraceId, resolve, reject })
    })
    // Marked handled: a released holder may never await `done`, matching `TraceStore`.
    done.catch(() => {})
    openHolds.add(reqId)
    post(active, {
      type: 'open',
      reqId,
      traceId,
      session,
      ...(sinceTraceId === undefined ? {} : { sinceTraceId }),
    })

    return {
      cached: wasCached,
      progress: () => ({ bytesRead: 0, totalBytes: 0 }),
      onProgress: () => () => {},
      done,
      release: () => {
        if (released) {
          return
        }
        released = true
        openHolds.delete(reqId)
        prefetchedViews.delete(reqId)
        if (pending.has(reqId) && worker === active && !disposed) {
          post(active, { type: 'release', reqId })
        } else {
          syncRef()
        }
      },
    }
  }

  async function loadView(traceId: string, sinceTraceId?: string): Promise<TraceViewPayload> {
    const prefetched = consumePrefetchedView(traceId, sinceTraceId)
    if (prefetched !== undefined) {
      return prefetched
    }
    const session = requireSession(traceId)
    const active = ensureWorker()
    const reqId = nextReqId++
    return new Promise<TraceViewPayload>((resolve, reject) => {
      pending.set(reqId, { kind: 'view', traceId, resolve, reject })
      post(active, {
        type: 'view',
        reqId,
        traceId,
        session,
        ...(sinceTraceId === undefined ? {} : { sinceTraceId }),
      })
    })
  }

  return {
    cachedKeys(): string[] {
      return [...cachedKeys]
    },

    watchedFiles(traceId: string): readonly string[] | undefined {
      return watchedInfoByTrace.get(traceId)?.files
    },

    unavailableLanes(traceId: string): readonly string[] | undefined {
      return watchedInfoByTrace.get(traceId)?.unavailableLanes
    },

    async isCached(key: string): Promise<boolean> {
      if (cachedKeys.includes(key)) {
        return true
      }
      if (!worker || disposed) {
        return false
      }
      const active = worker
      const reqId = nextReqId++
      try {
        return await new Promise<boolean>((resolve, reject) => {
          pending.set(reqId, { kind: 'has-cache', resolve, reject })
          post(active, { type: 'has-cache', reqId, key })
        })
      } catch {
        return false
      }
    },

    open(traceId: string): Promise<LoadHandle> {
      return openTrace(traceId)
    },

    openSince(traceId: string, sinceTraceId: string): Promise<LoadHandle> {
      return openTrace(traceId, sinceTraceId)
    },

    view(traceId: string): Promise<TraceViewPayload> {
      return loadView(traceId)
    },

    viewSince(traceId: string, sinceTraceId: string): Promise<TraceViewPayload> {
      return loadView(traceId, sinceTraceId)
    },

    async event(traceId: string, id: string): Promise<EventDetailPayload> {
      const session = requireSession(traceId)
      const active = ensureWorker()
      const reqId = nextReqId++
      return new Promise<EventDetailPayload>((resolve, reject) => {
        pending.set(reqId, { kind: 'event', resolve, reject })
        post(active, { type: 'event', reqId, traceId, id, session })
      })
    },

    async report(
      traceId: string,
      locale: ReportLocale | undefined,
      templateHtml: string,
    ): Promise<ReportExportPayload> {
      const session = requireSession(traceId)
      const active = ensureWorker()
      const reqId = nextReqId++
      return new Promise<ReportExportPayload>((resolve, reject) => {
        pending.set(reqId, { kind: 'report', resolve, reject })
        post(active, {
          type: 'report',
          reqId,
          traceId,
          ...(locale === undefined ? {} : { locale }),
          templateHtml,
          session,
        })
      })
    },

    dispose(): Promise<void> {
      if (disposePromise) {
        return disposePromise
      }
      disposed = true
      const active = worker
      worker = undefined
      failAllPending(namedError('LoadCancelledError', 'the worker is closed'))
      disposePromise = active ? active.terminate().then(() => undefined) : Promise.resolve()
      return disposePromise
    },

    isRunning(): boolean {
      return worker !== undefined
    },
  }
}
