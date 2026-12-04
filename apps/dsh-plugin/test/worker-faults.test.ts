import { writeFile } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createEstelaCore } from '@rivus/estela-server/core'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import * as z from 'zod/mini'
import { createChannelHost } from '../src/host/channel.ts'
import { mountHost } from '../src/host/mount.ts'
import { createSessionRegistry, FIXED_FAILURE_MESSAGE } from '../src/host/sessions.ts'
import { createWorkerTraceStore, type WorkerTraceStore } from '../src/host/worker-store.ts'
import {
  createFakeHostContext,
  createTempDirs,
  dshSession,
  openSchema,
  ownerPeer,
  viewSchema,
} from './worker-harness.ts'

const temps = createTempDirs()
const stores: WorkerTraceStore[] = []
const closeHooks: Array<() => Promise<void>> = []

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map(store => store.dispose()))
  await Promise.allSettled(closeHooks.splice(0).map(fn => fn()))
  await temps.cleanup()
})

interface ControlEvent {
  readonly event: 'open' | 'release'
  readonly reqId: number
  readonly traceId?: string
}

const controlEventSchema = z.object({
  event: z.union([z.literal('open'), z.literal('release')]),
  reqId: z.int(),
  traceId: z.optional(z.string()),
})

/**
 * Starts a loopback control channel paired with a generated worker script that notifies the test
 * whenever `open` or `release` reaches the worker and waits for explicit test commands before
 * replying. Closing the worker thread automatically closes its TCP socket.
 */
async function createGatedWorker(dir: string) {
  const events: ControlEvent[] = []
  const waiters: Array<() => void> = []
  let activeSocket: Socket | undefined
  let resolveSocketClose!: () => void
  const socketClosed = new Promise<void>(resolve => {
    resolveSocketClose = resolve
  })

  const server = createServer(socket => {
    activeSocket = socket
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8')
      let nl = buffer.indexOf('\n')
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (line.length > 0) {
          events.push(z.parse(controlEventSchema, JSON.parse(line)))
          for (const wake of waiters.splice(0)) {
            wake()
          }
        }
        nl = buffer.indexOf('\n')
      }
    })
    socket.on('close', () => {
      resolveSocketClose()
    })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = z.parse(z.object({ port: z.number() }), server.address())
  closeHooks.push(
    () =>
      new Promise<void>(resolve => {
        activeSocket?.destroy()
        server.close(() => resolve())
      }),
  )

  const workerFile = join(dir, 'gated-worker.mjs')
  await writeFile(
    workerFile,
    [
      "import { connect } from 'node:net'",
      "import { parentPort } from 'node:worker_threads'",
      `const socket = connect(${port}, '127.0.0.1')`,
      'const pendingOpens = new Map()',
      'const sendControl = msg => { socket.write(`${JSON.stringify(msg)}\\n`) }',
      'let buf = ""',
      'socket.on("data", chunk => {',
      '  buf += chunk.toString("utf8")',
      '  let nl = buf.indexOf("\\n")',
      '  while (nl !== -1) {',
      '    const line = buf.slice(0, nl).trim()',
      '    buf = buf.slice(nl + 1)',
      '    if (line.length > 0) {',
      '      const cmd = JSON.parse(line)',
      '      const open = pendingOpens.get(cmd.reqId)',
      '      if (open && cmd.action === "complete") {',
      '        pendingOpens.delete(cmd.reqId)',
      '        parentPort?.postMessage({',
      '          type: "open-done",',
      '          reqId: cmd.reqId,',
      '          cachedKeys: [open.traceId],',
      '          view: {',
      '            traceId: open.traceId,',
      '            bytes: 42,',
      '            trace: { events: [{ id: "ev-gated", payload: { text: "gated ok" } }] },',
      '            summary: {},',
      '          },',
      '        })',
      '      }',
      '    }',
      '    nl = buf.indexOf("\\n")',
      '  }',
      '})',
      'parentPort?.on("message", msg => {',
      '  if (!msg || typeof msg !== "object") { return }',
      '  if (msg.type === "open") {',
      '    pendingOpens.set(msg.reqId, { traceId: msg.traceId })',
      '    sendControl({ event: "open", reqId: msg.reqId, traceId: msg.traceId })',
      '  } else if (msg.type === "release") {',
      '    sendControl({ event: "release", reqId: msg.reqId })',
      '    if (pendingOpens.delete(msg.reqId)) {',
      '      parentPort?.postMessage({',
      '        type: "error",',
      '        reqId: msg.reqId,',
      '        name: "LoadCancelledError",',
      '        message: "load cancelled",',
      '        cachedKeys: [],',
      '      })',
      '    }',
      '  }',
      '})',
      '',
    ].join('\n'),
  )

  return {
    entryUrl: pathToFileURL(workerFile),
    async waitForEvent(predicate: (event: ControlEvent) => boolean): Promise<ControlEvent> {
      for (;;) {
        const found = events.find(predicate)
        if (found) {
          return found
        }
        await new Promise<void>(resolve => waiters.push(resolve))
      }
    },
    completeOpen(reqId: number): void {
      if (!activeSocket) {
        throw new Error('gated worker socket not connected')
      }
      activeSocket.write(`${JSON.stringify({ action: 'complete', reqId })}\n`)
    },
    socketClosed,
  }
}

async function setupWorkerChannel(entryUrl: URL, file: string, root: string) {
  const core = createEstelaCore({ redacts: true })
  let registry!: ReturnType<typeof createSessionRegistry>
  const workerStore = createWorkerTraceStore({
    entryUrl,
    redacts: true,
    home: root,
    resolve: id => registry.resolve(id),
  })
  stores.push(workerStore)
  registry = createSessionRegistry({
    persistence: { stat: async () => ({ location: { kind: 'jsonl', path: file } }) },
    fs: core.platform.fs,
    store: workerStore,
    redact: core.redact,
  })
  const channel = createChannelHost({ core: { store: workerStore, redact: core.redact }, sessions: registry })
  const opened = await channel.handler('session/open', { sessionId: 's' }, new AbortController().signal, ownerPeer)
  expect(opened.ok).toBe(true)
  const { traceId } = z.parse(openSchema, opened.ok ? opened.value : {})
  return { workerStore, channel, traceId }
}

describe('dsh plugin worker faults, cancellation, and disposal (#187)', () => {
  it('sends release for active holds on 1-of-2 and sole-caller abort without dropping surviving holders', async () => {
    const root = await temps.make('dsh-worker-abort-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('abort', ['hello'], root))
    const gated = await createGatedWorker(root)
    const { workerStore, channel, traceId } = await setupWorkerChannel(gated.entryUrl, file, root)

    // Two active callers reach the worker: aborting caller 1 sends release only for caller 1 while caller 2 completes.
    const ac1 = new AbortController()
    const ac2 = new AbortController()
    const p1 = channel.handler('trace/view', { traceId }, ac1.signal, ownerPeer)
    const open1 = await gated.waitForEvent(ev => ev.event === 'open')
    const p2 = channel.handler('trace/view', { traceId }, ac2.signal, ownerPeer)
    const open2 = await gated.waitForEvent(ev => ev.event === 'open' && ev.reqId !== open1.reqId)
    expect(channel.activeHoldCount()).toBe(2)

    ac1.abort()
    await gated.waitForEvent(ev => ev.event === 'release' && ev.reqId === open1.reqId)
    gated.completeOpen(open2.reqId)

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toEqual({
      ok: false,
      error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} },
    })
    expect(r2.ok).toBe(true)
    if (r2.ok) {
      expect(z.parse(viewSchema, r2.value).traceId).toBe(traceId)
    }
    expect(channel.activeHoldCount()).toBe(0)

    // Sole active caller aborts after open reaches the worker: release cancels it and cachedKeys stays empty.
    const ac3 = new AbortController()
    const p3 = channel.handler('trace/view', { traceId }, ac3.signal, ownerPeer)
    const open3 = await gated.waitForEvent(
      ev => ev.event === 'open' && ev.reqId !== open1.reqId && ev.reqId !== open2.reqId,
    )
    expect(channel.activeHoldCount()).toBe(1)

    ac3.abort()
    await gated.waitForEvent(ev => ev.event === 'release' && ev.reqId === open3.reqId)
    const r3 = await p3
    expect(r3).toEqual({
      ok: false,
      error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} },
    })
    expect(workerStore.cachedKeys()).toEqual([])
    expect(channel.activeHoldCount()).toBe(0)

    channel.dispose()
    await workerStore.dispose()
  })

  it('terminates an actively running worker on mid-flight dispose even when rpc unregister throws', async () => {
    const root = await temps.make('dsh-worker-dispose-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('dispose', ['hello'], root))
    const gated = await createGatedWorker(root)

    const harness = createFakeHostContext(
      { stat: async () => ({ location: { kind: 'jsonl', path: file } }) },
      {
        onUnregister() {
          throw new Error('dsh unregister failed')
        },
      },
    )
    mountHost(harness.ctx, { workerEntry: gated.entryUrl, workerHome: root })

    const opened = await harness.call('session/open', { sessionId: 'dispose' })
    expect(opened.ok).toBe(true)
    if (!opened.ok) {
      return
    }

    const inFlight = harness.call('trace/view', opened.value)
    await gated.waitForEvent(ev => ev.event === 'open')

    // Dispose must not throw even though unregister() throws, and must still terminate the worker thread.
    await expect(harness.dispose()).resolves.toBeUndefined()
    await gated.socketClosed
    await expect(inFlight).resolves.toEqual({
      ok: false,
      error: { code: 'estela/closed', message: 'the plugin is closed', details: {} },
    })
  })

  it('recovers cleanly if the worker exits unexpectedly mid-request without throwing into dsh', async () => {
    const root = await temps.make('dsh-worker-crash-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('crash', ['hello'], root))
    const crashingWorker = join(root, 'crashing-worker.mjs')
    await writeFile(
      crashingWorker,
      "import { parentPort } from 'node:worker_threads'; parentPort?.once('message', () => process.exit(42));\n",
    )

    const { workerStore, channel, traceId } = await setupWorkerChannel(pathToFileURL(crashingWorker), file, root)
    const failed = await channel.handler('trace/view', { traceId }, new AbortController().signal, ownerPeer)
    expect(failed).toEqual({
      ok: false,
      error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} },
    })
    expect(workerStore.isRunning()).toBe(false)
    expect(workerStore.cachedKeys()).toEqual([])
    expect(channel.activeHoldCount()).toBe(0)

    channel.dispose()
    await workerStore.dispose()
  })

  it('rejects malformed worker replies at the boundary, terminates the worker, and clears cachedKeys', async () => {
    const root = await temps.make('dsh-worker-malformed-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('malformed', ['hello'], root))

    for (const [label, payloadLiteral] of [
      ['null', 'null'],
      ['missing-cached-keys', '{ type: "open-done", reqId: msg.reqId }'],
    ] as const) {
      const badWorker = join(root, `bad-worker-${label}.mjs`)
      await writeFile(
        badWorker,
        `import { parentPort } from 'node:worker_threads'; parentPort?.once('message', msg => { parentPort?.postMessage(${payloadLiteral}); });\n`,
      )
      const { workerStore, channel, traceId } = await setupWorkerChannel(pathToFileURL(badWorker), file, root)
      const failed = await channel.handler('trace/view', { traceId }, new AbortController().signal, ownerPeer)
      expect(failed).toEqual({
        ok: false,
        error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} },
      })
      expect(workerStore.isRunning()).toBe(false)
      expect(workerStore.cachedKeys()).toEqual([])
      expect(channel.activeHoldCount()).toBe(0)
      channel.dispose()
      await workerStore.dispose()
    }
  })
})
