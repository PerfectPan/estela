import { Worker } from 'node:worker_threads'
import type { EventDetail, LoadHandle, ResolvedSession, TraceViewResult } from '@rivus/estela-rpc/trace-store'
import {
  cloneResolvedSession,
  WORKER_MARKER,
  type HostTraceStore,
  type WorkerBootstrap,
  type WorkerRequest,
  type WorkerResponse,
} from './worker-protocol.ts'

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
  | { readonly kind: 'open'; readonly resolve: () => void; readonly reject: (error: Error) => void }
  | {
      readonly kind: 'view'
      readonly resolve: (value: TraceViewResult) => void
      readonly reject: (error: Error) => void
    }
  | { readonly kind: 'event'; readonly resolve: (value: EventDetail) => void; readonly reject: (error: Error) => void }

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
    cachedKeys = []
    for (const entry of entries) {
      entry.reject(error)
    }
  }

  function handleMessage(message: WorkerResponse): void {
    cachedKeys = message.cachedKeys
    const call = pending.get(message.reqId)
    if (!call) {
      syncRef()
      return
    }
    pending.delete(message.reqId)

    if (message.type === 'error') {
      openHolds.delete(message.reqId)
      syncRef()
      call.reject(namedError(message.name, message.message))
      return
    }
    syncRef()
    if (message.type === 'open-done' && call.kind === 'open') {
      call.resolve()
      return
    }
    if (message.type === 'view-ok' && call.kind === 'view') {
      call.resolve(message.value)
      return
    }
    if (message.type === 'event-ok' && call.kind === 'event') {
      call.resolve(message.value)
      return
    }
    call.reject(new Error('unexpected worker reply'))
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
    created.on('message', (message: WorkerResponse) => {
      if (worker !== created) {
        return
      }
      handleMessage(message)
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

  function requireSession(traceId: string): ResolvedSession {
    const found = options.resolve(traceId)
    if (!found) {
      throw new Error(`unknown trace id: ${traceId}`)
    }
    return cloneResolvedSession(found)
  }

  return {
    cachedKeys(): string[] {
      return [...cachedKeys]
    },

    async open(traceId: string): Promise<LoadHandle> {
      const session = requireSession(traceId)
      const active = ensureWorker()
      const reqId = nextReqId++
      const wasCached = cachedKeys.includes(session.key)
      let released = false

      const done = new Promise<void>((resolve, reject) => {
        pending.set(reqId, { kind: 'open', resolve, reject })
      })
      // Marked handled: a released holder may never await `done`, matching `TraceStore`.
      done.catch(() => {})
      openHolds.add(reqId)
      post(active, { type: 'open', reqId, traceId, session })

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
          if (worker === active && !disposed) {
            post(active, { type: 'release', reqId })
          } else {
            syncRef()
          }
        },
      }
    },

    async view(traceId: string): Promise<TraceViewResult> {
      const session = requireSession(traceId)
      const active = ensureWorker()
      const reqId = nextReqId++
      return new Promise<TraceViewResult>((resolve, reject) => {
        pending.set(reqId, { kind: 'view', resolve, reject })
        post(active, { type: 'view', reqId, traceId, session })
      })
    },

    async event(traceId: string, id: string): Promise<EventDetail> {
      const session = requireSession(traceId)
      const active = ensureWorker()
      const reqId = nextReqId++
      return new Promise<EventDetail>((resolve, reject) => {
        pending.set(reqId, { kind: 'event', resolve, reject })
        post(active, { type: 'event', reqId, traceId, id, session })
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
