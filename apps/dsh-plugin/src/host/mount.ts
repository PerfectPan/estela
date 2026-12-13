import process from 'node:process'
import { createEstelaCore, type EstelaCoreOptions } from '@rivus/estela-server/core'
import { CHANNEL } from '../contract/channel.ts'
import { createChannelHost } from './channel.ts'
import { resolveConnectionRpc, type HostContext } from './rpc.ts'
import { createSessionRegistry } from './sessions.ts'
import { createWorkerTraceStore, type WorkerTraceStore } from './worker/store-proxy.ts'

interface MountHostOptions {
  readonly platform?: EstelaCoreOptions['platform']
  /** Module URL spawned as the `worker_threads` worker when no custom `platform` is injected. */
  readonly workerEntry?: string | URL
  /** Overrides `platform.home` passed to the worker when `workerEntry` is used. */
  readonly workerHome?: string
  /** Optional override for reading the pre-baked report shell HTML template in tests. */
  readonly readReportShell?: () => Promise<string>
}

/**
 * Mounts the `/estela` channel inside `ctx.effect` and binds its disposer to release every open
 * load hold, clear all issued trace ids, and terminate any spawned worker thread.
 *
 * When no custom `platform` is injected (normal dsh runtime), `TraceStore` runs inside a lazily
 * spawned `worker_threads` worker so decompression, parsing, redaction, and `fitView` stay off
 * dsh's event loop. Tests that inject custom `platform.fs` mocks stay in-process.
 */
export function mountHost(ctx: HostContext, options: MountHostOptions = {}): void {
  const redacts = (options.platform?.env ?? process.env).ESTELA_REDACT !== '0'
  let resolveTrace: EstelaCoreOptions['resolve'] = () => undefined
  const core = createEstelaCore({
    ...(options.platform ? { platform: options.platform } : {}),
    redacts,
    resolve: traceId => resolveTrace?.(traceId),
  })
  const workerStore: WorkerTraceStore | undefined =
    options.platform === undefined && options.workerEntry !== undefined
      ? createWorkerTraceStore({
          entryUrl: options.workerEntry,
          redacts,
          home: options.workerHome ?? core.platform.home,
          resolve: traceId => resolveTrace?.(traceId),
        })
      : undefined
  const store = workerStore ?? core.store
  const sessions = createSessionRegistry({
    persistence: ctx.sessionPersistence,
    fs: core.platform.fs,
    store,
    redact: core.redact,
  })
  resolveTrace = traceId => sessions.resolve(traceId)
  const channel = createChannelHost({
    core: { store, redact: core.redact, report: core.report },
    sessions,
    ...(options.readReportShell ? { readReportShell: options.readReportShell } : {}),
  })

  ctx.effect(() => {
    const rpc = resolveConnectionRpc(ctx.connection)
    const unregister = rpc.handle(CHANNEL, channel.handler)
    return async () => {
      channel.dispose()
      try {
        await unregister?.()
      } catch {
        // Keep disposal fault-contained: an unregister error must not leak the worker or reach dsh.
      } finally {
        try {
          await workerStore?.dispose()
        } catch {
          // Worker termination must never throw into dsh.
        }
      }
    }
  }, '@rivus/dsh-estela: /estela rpc channel')
}
