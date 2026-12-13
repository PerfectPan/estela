import { Buffer } from 'node:buffer'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { gzipSync } from 'node:zlib'
import {
  injectReportData,
  reportFilename,
  type EventDetail,
  type LoadHandle,
  type ResolvedSession,
  type TraceViewAppend,
  type TraceViewResult,
} from '@rivus/estela-core'
import { createEstelaCore } from '@rivus/estela-server/core'
import * as z from 'zod/mini'
import {
  isEventDetail,
  isTraceViewAppend,
  isTraceViewResult,
  type EventDetailPayload,
  type TraceViewPayload,
} from '../../contract/view-codec.ts'
import {
  workerBootstrapSchema,
  workerRequestSchema,
  type WorkerBootstrap,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol.ts'

/** Maximum number of recently resolved sessions remembered in the worker (exceeds the host's 16-id window). */
const MAX_WORKER_SESSIONS = 32

interface TrackedHold {
  readonly traceId: string
  released: boolean
  handle?: LoadHandle
}

/** Reads `entry.released` without TypeScript narrowing a pre-await `false` across `await`. */
function isReleased(entry: TrackedHold): boolean {
  return entry.released
}

function createCoreForWorker(bootstrap: WorkerBootstrap, resolve: (traceId: string) => ResolvedSession | undefined) {
  if (bootstrap.home === undefined) {
    return createEstelaCore({ redacts: bootstrap.redacts, resolve })
  }
  const basePlatform = createEstelaCore({ redacts: bootstrap.redacts }).platform
  return createEstelaCore({
    platform: { ...basePlatform, home: bootstrap.home },
    redacts: bootstrap.redacts,
    resolve,
  })
}

function runWorker(bootstrap: WorkerBootstrap): void {
  if (!parentPort) {
    return
  }
  const port = parentPort

  const sessions = new Map<string, ResolvedSession>()
  const pinCounts = new Map<string, number>()
  const holds = new Map<number, TrackedHold>()
  const inFlightOpens = new Map<string, Set<Promise<void>>>()
  const activeStoreOpens = new Map<string, number>()
  const encodedViews = new WeakMap<object, { readonly traceId: string; readonly encoded: TraceViewPayload }>()
  const core = createCoreForWorker(bootstrap, traceId => sessions.get(traceId))

  function compressPayload<T extends TraceViewResult | TraceViewAppend>(value: T): TraceViewPayload {
    const raw = Buffer.from(JSON.stringify(value), 'utf8')
    const data = gzipSync(raw, { level: 1 }).toString('base64')
    // Never inflate a view past its raw JSON byte size: incompressible high-entropy strings can grow
    // under gzip+base64, so fall back to raw JSON (preserving the 12 MB budget whenever fitView fits,
    // and keeping withinBudget=false floor views at or below raw JSON size).
    return data.length + 48 <= raw.byteLength ? { encoding: 'gzip-base64', data } : value
  }

  function encodeView(view: TraceViewResult | TraceViewAppend): TraceViewPayload {
    if (isTraceViewAppend(view)) {
      return compressPayload(view)
    }
    if (!isTraceViewResult(view)) {
      throw new Error('incomplete trace view from store')
    }
    const cached = encodedViews.get(view.trace)
    if (cached?.traceId === view.traceId) {
      return cached.encoded
    }
    const encoded = compressPayload(view)
    encodedViews.set(view.trace, { traceId: view.traceId, encoded })
    return encoded
  }

  async function watchedInfoOf(traceId: string): Promise<{ watchedFiles?: string[]; unavailableLanes?: string[] }> {
    try {
      const target = await core.store.watchedTarget(traceId)
      return { watchedFiles: [...target.files], unavailableLanes: [...target.unavailableLanes] }
    } catch {
      return {}
    }
  }

  function encodeEvent(event: EventDetail): EventDetailPayload {
    if (!isEventDetail(event)) {
      throw new Error('incomplete event detail from store')
    }
    const raw = Buffer.from(JSON.stringify(event), 'utf8')
    const data = gzipSync(raw, { level: 1 }).toString('base64')
    const unavailableExtra =
      event.originalUnavailable === undefined ? 0 : Buffer.byteLength(event.originalUnavailable, 'utf8') + 24
    if (data.length + 48 + unavailableExtra <= raw.byteLength) {
      return {
        encoding: 'gzip-base64',
        data,
        ...(event.originalUnavailable === undefined ? {} : { originalUnavailable: event.originalUnavailable }),
      }
    }
    return event
  }

  function hasActiveStoreOpen(key: string): boolean {
    return (activeStoreOpens.get(key) ?? 0) > 0
  }

  /**
   * Guards against stale host-side cache hits: if the worker's 3-slot cache has evicted `session.key`
   * before the host saw the updated `cachedKeys`, verify `expect` with one `stat` so a changed log
   * fails with `SnapshotChangedError` instead of being read and parsed from disk.
   */
  async function assertExpectedStampIfCold(traceId: string, session: ResolvedSession): Promise<void> {
    if (session.expect === undefined) {
      return
    }
    if (core.store.cachedKeys().includes(session.key) || hasActiveStoreOpen(session.key)) {
      return
    }
    const failStale = (): never => {
      const error = new Error(`snapshot of ${traceId} changed`)
      error.name = 'SnapshotChangedError'
      throw error
    }
    const info = await core.platform.fs.stat(session.target.path, { followSymlinks: true })
    if (!info || info.size !== session.expect.size || info.mtimeMs !== session.expect.mtimeMs) {
      failStale()
    }
    for (const extra of session.expectFiles ?? []) {
      const extraInfo = await core.platform.fs.stat(extra.path, { followSymlinks: true })
      if (extra.stamp === null) {
        if (extraInfo !== undefined) {
          failStale()
        }
      } else if (!extraInfo || extraInfo.size !== extra.stamp.size || extraInfo.mtimeMs !== extra.stamp.mtimeMs) {
        failStale()
      }
    }
  }

  function pruneSessions(): void {
    if (sessions.size <= MAX_WORKER_SESSIONS) {
      return
    }
    for (const key of sessions.keys()) {
      if (sessions.size <= MAX_WORKER_SESSIONS) {
        break
      }
      if ((pinCounts.get(key) ?? 0) === 0) {
        sessions.delete(key)
      }
    }
  }

  function pinSession(traceId: string, session: ResolvedSession): () => void {
    // Pin before inserting and pruning so concurrent bursts past MAX_WORKER_SESSIONS never evict the incoming id.
    pinCounts.set(traceId, (pinCounts.get(traceId) ?? 0) + 1)
    sessions.delete(traceId)
    sessions.set(traceId, session)
    pruneSessions()
    let done = false
    return () => {
      if (done) {
        return
      }
      done = true
      const next = (pinCounts.get(traceId) ?? 1) - 1
      if (next <= 0) {
        pinCounts.delete(traceId)
        pruneSessions()
      } else {
        pinCounts.set(traceId, next)
      }
    }
  }

  function reply(message: WorkerResponse): void {
    port.postMessage(message)
  }

  function replyError(reqId: number, error: unknown): void {
    const name = error instanceof Error ? error.name : 'Error'
    const message = error instanceof Error ? error.message : String(error)
    reply({ type: 'error', reqId, name, message, cachedKeys: core.store.cachedKeys() })
  }

  async function handleOpen(req: Extract<WorkerRequest, { type: 'open' }>): Promise<void> {
    const unpin = pinSession(req.traceId, req.session)
    const entry: TrackedHold = { traceId: req.traceId, released: false }
    holds.set(req.reqId, entry)
    let countedOpen = false
    try {
      await assertExpectedStampIfCold(req.traceId, req.session)
      if (isReleased(entry)) {
        reply({ type: 'open-done', reqId: req.reqId, cachedKeys: core.store.cachedKeys() })
        return
      }
      activeStoreOpens.set(req.session.key, (activeStoreOpens.get(req.session.key) ?? 0) + 1)
      countedOpen = true
      const handle = await core.store.open(req.traceId)
      entry.handle = handle
      if (isReleased(entry)) {
        holds.delete(req.reqId)
        handle.release()
      }
      await handle.done
      if (isReleased(entry)) {
        reply({ type: 'open-done', reqId: req.reqId, cachedKeys: core.store.cachedKeys() })
        return
      }
      // Build and gzip-encode the view (or incremental delta) before replying so neither eviction nor
      // structured clone touches dsh's event loop.
      const loadedView =
        req.sinceTraceId !== undefined
          ? await core.store.viewSince(req.traceId, req.sinceTraceId)
          : await core.store.view(req.traceId)
      const view = encodeView(loadedView)
      const watched = await watchedInfoOf(req.traceId)
      if (isReleased(entry)) {
        reply({ type: 'open-done', reqId: req.reqId, cachedKeys: core.store.cachedKeys() })
        return
      }
      reply({
        type: 'open-done',
        reqId: req.reqId,
        view,
        ...watched,
        cachedKeys: core.store.cachedKeys(),
      })
    } catch (error) {
      replyError(req.reqId, error)
    } finally {
      if (countedOpen) {
        const next = (activeStoreOpens.get(req.session.key) ?? 1) - 1
        if (next <= 0) {
          activeStoreOpens.delete(req.session.key)
        } else {
          activeStoreOpens.set(req.session.key, next)
        }
      }
      holds.delete(req.reqId)
      if (!isReleased(entry)) {
        entry.released = true
        entry.handle?.release()
      }
      unpin()
    }
  }

  function handleRelease(reqId: number): void {
    const entry = holds.get(reqId)
    if (!entry) {
      return
    }
    entry.released = true
    if (entry.handle) {
      holds.delete(reqId)
      entry.handle.release()
    }
  }

  async function runPinned(
    reqId: number,
    traceId: string,
    session: ResolvedSession,
    run: () => Promise<WorkerResponse>,
  ): Promise<void> {
    const unpin = pinSession(traceId, session)
    try {
      reply(await run())
    } catch (error) {
      replyError(reqId, error)
    } finally {
      unpin()
    }
  }

  function handleView(req: Extract<WorkerRequest, { type: 'view' }>): Promise<void> {
    return runPinned(req.reqId, req.traceId, req.session, async () => {
      await assertExpectedStampIfCold(req.traceId, req.session)
      const loadedView =
        req.sinceTraceId !== undefined
          ? await core.store.viewSince(req.traceId, req.sinceTraceId)
          : await core.store.view(req.traceId)
      const value = encodeView(loadedView)
      const watched = await watchedInfoOf(req.traceId)
      return { type: 'view-ok', reqId: req.reqId, value, ...watched, cachedKeys: core.store.cachedKeys() }
    })
  }

  function handleEvent(req: Extract<WorkerRequest, { type: 'event' }>): Promise<void> {
    return runPinned(req.reqId, req.traceId, req.session, async () => {
      await assertExpectedStampIfCold(req.traceId, req.session)
      const value = encodeEvent(await core.store.event(req.traceId, req.id))
      return { type: 'event-ok', reqId: req.reqId, value, cachedKeys: core.store.cachedKeys() }
    })
  }

  function handleReport(req: Extract<WorkerRequest, { type: 'report' }>): Promise<void> {
    return runPinned(req.reqId, req.traceId, req.session, async () => {
      await assertExpectedStampIfCold(req.traceId, req.session)
      const report = await core.report(req.traceId, req.locale)
      const html = injectReportData(req.templateHtml, report)
      return {
        type: 'report-ok',
        reqId: req.reqId,
        value: {
          filename: reportFilename(report.trace.session.id),
          html,
          truncated: report.truncated,
          events: report.events.length,
          total: report.total,
        },
        cachedKeys: core.store.cachedKeys(),
      }
    })
  }

  async function handleHasCache(req: Extract<WorkerRequest, { type: 'has-cache' }>): Promise<void> {
    try {
      const current = core.store.cachedKeys()
      if (current.includes(req.key)) {
        reply({ type: 'has-cache-ok', reqId: req.reqId, cached: true, cachedKeys: current })
        return
      }
      const active = inFlightOpens.get(req.key)
      if (active && active.size > 0) {
        await Promise.allSettled(active)
      }
      const keys = core.store.cachedKeys()
      reply({ type: 'has-cache-ok', reqId: req.reqId, cached: keys.includes(req.key), cachedKeys: keys })
    } catch (error) {
      replyError(req.reqId, error)
    }
  }

  port.on('message', (raw: unknown) => {
    const parsed = z.safeParse(workerRequestSchema, raw)
    if (!parsed.success) {
      return
    }
    const req = parsed.data
    switch (req.type) {
      case 'open': {
        const key = req.session.key
        let active = inFlightOpens.get(key)
        if (!active) {
          active = new Set()
          inFlightOpens.set(key, active)
        }
        const task = handleOpen(req)
        active.add(task)
        void task.finally(() => {
          active.delete(task)
          if (active.size === 0) {
            inFlightOpens.delete(key)
          }
        })
        break
      }
      case 'release': {
        handleRelease(req.reqId)
        break
      }
      case 'view': {
        void handleView(req)
        break
      }
      case 'event': {
        void handleEvent(req)
        break
      }
      case 'report': {
        void handleReport(req)
        break
      }
      case 'has-cache': {
        void handleHasCache(req)
        break
      }
    }
  })
}

/**
 * Starts the dsh plugin's worker loop when the module is loaded as a `worker_threads` worker
 * spawned by `createWorkerTraceStore`. Does nothing on the host thread.
 */
export function startWorkerIfRequested(): boolean {
  if (isMainThread) {
    return false
  }
  const parsed = z.safeParse(workerBootstrapSchema, workerData)
  if (!parsed.success) {
    return false
  }
  runWorker(parsed.data)
  return true
}
