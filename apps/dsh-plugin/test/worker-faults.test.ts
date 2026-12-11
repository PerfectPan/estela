import { appendFile, writeFile } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import * as z from 'zod/mini'
import { mountHost } from '../src/host/mount.ts'
import { FIXED_FAILURE_MESSAGE } from '../src/host/sessions.ts'
import type { WorkerTraceStore } from '../src/host/worker/store-proxy.ts'
import {
  bumpMtime,
  createFakeHostContext,
  createTempDirs,
  decodeWorkerEvent,
  decodeWorkerView,
  dshSession,
  firstUserText,
  hostEntryUrl,
  openSchema,
  ownerPeer,
  setupWorkerChannel,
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
  readonly event: 'open' | 'release' | 'has-cache'
  readonly reqId: number
  readonly traceId?: string
  readonly key?: string
}

const controlEventSchema = z.object({
  event: z.union([z.literal('open'), z.literal('release'), z.literal('has-cache')]),
  reqId: z.int(),
  traceId: z.optional(z.string()),
  key: z.optional(z.string()),
})

/**
 * Loopback control channel paired with a generated worker script that reports `open`, `release`,
 * and `has-cache` arrivals to the test and waits for explicit commands before replying.
 * Terminating the worker closes its TCP socket automatically.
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
      "import { gzipSync } from 'node:zlib'",
      `const socket = connect(${port}, '127.0.0.1')`,
      'const pendingOpens = new Map()',
      'const pendingCacheChecks = []',
      'const cached = new Set()',
      'const sendControl = msg => { socket.write(`${JSON.stringify(msg)}\\n`) }',
      'const makeView = traceId => {',
      '  const full = {',
      '    traceId, bytes: 42,',
      '    trace: {',
      '      schema: "estela", agent: "dsh", session: { id: "s" }, capabilities: [],',
      '      agents: [{ id: "main" }], skipped: [],',
      '      events: [{ id: "ev-gated", seq: 1, ts: 1767225601000, kind: "user", payload: { text: "gated ok" }, source: { file: "0", offset: 0, length: 10, line: 1 } }],',
      '    },',
      '    summary: {},',
      '  }',
      '  return { encoding: "gzip-base64", data: gzipSync(Buffer.from(JSON.stringify(full), "utf8"), { level: 1 }).toString("base64") }',
      '}',
      'const flushCacheChecks = key => {',
      '  for (let i = pendingCacheChecks.length - 1; i >= 0; i -= 1) {',
      '    const item = pendingCacheChecks[i]',
      '    if (item.key === key) {',
      '      pendingCacheChecks.splice(i, 1)',
      '      parentPort?.postMessage({ type: "has-cache-ok", reqId: item.reqId, cached: cached.has(key), cachedKeys: [...cached] })',
      '    }',
      '  }',
      '}',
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
      '        cached.add(open.key)',
      '        parentPort?.postMessage({ type: "open-done", reqId: cmd.reqId, cachedKeys: [...cached], view: makeView(open.traceId) })',
      '        flushCacheChecks(open.key)',
      '      } else if (open && cmd.action === "fail-stale") {',
      '        pendingOpens.delete(cmd.reqId)',
      '        parentPort?.postMessage({ type: "error", reqId: cmd.reqId, name: "SnapshotChangedError", message: "stale", cachedKeys: [...cached] })',
      '        flushCacheChecks(open.key)',
      '      }',
      '    }',
      '    nl = buf.indexOf("\\n")',
      '  }',
      '})',
      'parentPort?.on("message", msg => {',
      '  if (!msg || typeof msg !== "object") { return }',
      '  if (msg.type === "open") {',
      '    if (cached.has(msg.session.key)) {',
      '      parentPort?.postMessage({ type: "open-done", reqId: msg.reqId, cachedKeys: [...cached], view: makeView(msg.traceId) })',
      '      return',
      '    }',
      '    pendingOpens.set(msg.reqId, { traceId: msg.traceId, key: msg.session.key })',
      '    sendControl({ event: "open", reqId: msg.reqId, traceId: msg.traceId })',
      '  } else if (msg.type === "release") {',
      '    sendControl({ event: "release", reqId: msg.reqId })',
      '    const removed = pendingOpens.get(msg.reqId)',
      '    if (removed) {',
      '      pendingOpens.delete(msg.reqId)',
      '      parentPort?.postMessage({ type: "error", reqId: msg.reqId, name: "LoadCancelledError", message: "load cancelled", cachedKeys: [...cached] })',
      '      flushCacheChecks(removed.key)',
      '    }',
      '  } else if (msg.type === "has-cache") {',
      '    sendControl({ event: "has-cache", reqId: msg.reqId, key: msg.key })',
      '    if (cached.has(msg.key)) {',
      '      parentPort?.postMessage({ type: "has-cache-ok", reqId: msg.reqId, cached: true, cachedKeys: [...cached] })',
      '    } else if ([...pendingOpens.values()].some(entry => entry.key === msg.key)) {',
      '      pendingCacheChecks.push({ reqId: msg.reqId, key: msg.key })',
      '    } else {',
      '      parentPort?.postMessage({ type: "has-cache-ok", reqId: msg.reqId, cached: false, cachedKeys: [...cached] })',
      '    }',
      '  } else if (msg.type === "event") {',
      '    parentPort?.postMessage({',
      '      type: "event-ok", reqId: msg.reqId, cachedKeys: [...cached],',
      '      value: {',
      '        id: msg.id, kind: "user", seq: 1, ts: 1767225601000,',
      '        payload: { text: "gated ok" },',
      '        source: { file: "session.v4.jsonl", offset: 0, length: 10, line: 1 },',
      '        original: { ok: true },',
      '      },',
      '    })',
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
    send(cmd: { action: 'complete' | 'fail-stale'; reqId: number }): void {
      if (!activeSocket) {
        throw new Error('gated worker socket not connected')
      }
      activeSocket.write(`${JSON.stringify(cmd)}\n`)
    },
    socketClosed,
  }
}

describe('dsh plugin worker faults, cancellation, and disposal (#187)', () => {
  it('keeps the host event loop servicing timers and other RPCs while a worker load is pending', async () => {
    const root = await temps.make('dsh-worker-progress-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('progress', ['hello'], root))
    const gated = await createGatedWorker(root)
    const { workerStore, channel, traceId } = await setupWorkerChannel(gated.entryUrl, file, root, stores)

    const pendingView = channel.handler('trace/view', { traceId }, new AbortController().signal, ownerPeer)
    const openEv = await gated.waitForEvent(ev => ev.event === 'open')

    // Host timer and another RPC both complete while the worker open is still blocked.
    const timerFired = await new Promise<boolean>(resolve => setTimeout(() => resolve(true), 0))
    const secondOpen = await channel.handler(
      'session/open',
      { sessionId: 's' },
      new AbortController().signal,
      ownerPeer,
    )
    expect(timerFired).toBe(true)
    expect(secondOpen.ok).toBe(true)

    gated.send({ action: 'complete', reqId: openEv.reqId })
    const view = await pendingView
    expect(view.ok).toBe(true)

    channel.dispose()
    await workerStore.dispose()
  })

  it('confirms cache status with the worker before invalidating a snapshot on concurrent file append', async () => {
    const root = await temps.make('dsh-worker-cache-race-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('race', ['initial'], root))
    const gated = await createGatedWorker(root)
    const { workerStore, channel, traceId } = await setupWorkerChannel(gated.entryUrl, file, root, stores)

    // Request 1 enters the worker; before open-done returns, the log file grows and Request 2 arrives.
    const req1 = channel.handler('trace/view', { traceId }, new AbortController().signal, ownerPeer)
    const open1 = await gated.waitForEvent(ev => ev.event === 'open')

    await appendFile(file, '{"type":"turn/end","seq":2,"time":1767225602000,"data":{"turn":1}}\n')
    await bumpMtime(file, 5000)

    const req2 = channel.handler('trace/view', { traceId }, new AbortController().signal, ownerPeer)
    await gated.waitForEvent(ev => ev.event === 'has-cache' && ev.key === traceId)

    // Request 1 finishes and populates the worker cache -> has-cache confirms cached=true, keeping traceId valid.
    gated.send({ action: 'complete', reqId: open1.reqId })
    const [res1, res2] = await Promise.all([req1, req2])
    expect(res1.ok).toBe(true)
    expect(res2.ok).toBe(true)

    // Selecting an event on the returned view must still resolve and read back cleanly.
    const evRes = await channel.handler(
      'trace/event',
      { traceId, id: 'ev-gated' },
      new AbortController().signal,
      ownerPeer,
    )
    expect(evRes.ok).toBe(true)
    if (evRes.ok) {
      expect((await decodeWorkerEvent(evRes.value)).original).toBeDefined()
    }

    // Conversely, if an in-flight cold load fails stale, has-cache confirms a miss and invalidates the id.
    const reopened = await channel.handler('session/open', { sessionId: 's' }, new AbortController().signal, ownerPeer)
    expect(reopened.ok).toBe(true)
    if (reopened.ok) {
      const id2 = z.parse(openSchema, reopened.value).traceId
      const staleReq1 = channel.handler('trace/view', { traceId: id2 }, new AbortController().signal, ownerPeer)
      const staleOpen = await gated.waitForEvent(ev => ev.event === 'open' && ev.traceId === id2)
      await appendFile(file, '{"type":"turn/end","seq":3,"time":1767225603000,"data":{"turn":2}}\n')
      await bumpMtime(file, 5000)
      const staleReq2 = channel.handler('trace/view', { traceId: id2 }, new AbortController().signal, ownerPeer)
      await gated.waitForEvent(ev => ev.event === 'has-cache' && ev.key === id2)
      gated.send({ action: 'fail-stale', reqId: staleOpen.reqId })
      const [sr1, sr2] = await Promise.all([staleReq1, staleReq2])
      expect(sr1.ok).toBe(false)
      expect(sr2.ok).toBe(false)
      if (!sr2.ok) {
        expect(sr2.error.code).toBe('estela/stale')
      }
    }

    channel.dispose()
    await workerStore.dispose()
  })

  it('sends release for active holds on 1-of-2 and sole-caller abort without dropping surviving holders', async () => {
    const root = await temps.make('dsh-worker-abort-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('abort', ['hello'], root))
    const gated = await createGatedWorker(root)
    const { workerStore, channel, traceId } = await setupWorkerChannel(gated.entryUrl, file, root, stores)

    const ac1 = new AbortController()
    const ac2 = new AbortController()
    const p1 = channel.handler('trace/view', { traceId }, ac1.signal, ownerPeer)
    const open1 = await gated.waitForEvent(ev => ev.event === 'open')
    const p2 = channel.handler('trace/view', { traceId }, ac2.signal, ownerPeer)
    const open2 = await gated.waitForEvent(ev => ev.event === 'open' && ev.reqId !== open1.reqId)
    expect(channel.activeHoldCount()).toBe(2)

    ac1.abort()
    await gated.waitForEvent(ev => ev.event === 'release' && ev.reqId === open1.reqId)
    gated.send({ action: 'complete', reqId: open2.reqId })

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toEqual({ ok: false, error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} } })
    expect(r2.ok).toBe(true)
    if (r2.ok) {
      expect((await decodeWorkerView(r2.value)).traceId).toBe(traceId)
    }
    expect(channel.activeHoldCount()).toBe(0)

    // Open a fresh uncached trace id for the sole-caller cancel check.
    await appendFile(file, '{"type":"turn/end","seq":2,"time":1767225602000,"data":{"turn":1}}\n')
    await bumpMtime(file, 5000)
    const opened2 = await channel.handler('session/open', { sessionId: 's' }, new AbortController().signal, ownerPeer)
    expect(opened2.ok).toBe(true)
    if (opened2.ok) {
      const traceId2 = z.parse(openSchema, opened2.value).traceId
      const acSole = new AbortController()
      const pSole = channel.handler('trace/view', { traceId: traceId2 }, acSole.signal, ownerPeer)
      const openSole = await gated.waitForEvent(ev => ev.event === 'open' && ev.traceId === traceId2)
      expect(channel.activeHoldCount()).toBe(1)
      acSole.abort()
      await gated.waitForEvent(ev => ev.event === 'release' && ev.reqId === openSole.reqId)
      const rSole = await pSole
      expect(rSole).toEqual({
        ok: false,
        error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} },
      })
      expect(workerStore.cachedKeys()).not.toContain(traceId2)
      expect(channel.activeHoldCount()).toBe(0)
    }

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

    await expect(harness.dispose()).resolves.toBeUndefined()
    await gated.socketClosed
    await expect(inFlight).resolves.toEqual({
      ok: false,
      error: { code: 'estela/closed', message: 'the plugin is closed', details: {} },
    })
  })

  it('recovers on the same mounted store after a worker crash and rejects malformed replies at the boundary', async () => {
    const root = await temps.make('dsh-worker-crash-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('crash', ['recovered after crash'], root))

    const flagFile = join(root, 'crashed-once.flag')
    const crashOnceWorker = join(root, 'crash-once-worker.mjs')
    await writeFile(
      crashOnceWorker,
      [
        "import { existsSync, writeFileSync } from 'node:fs'",
        "import { parentPort } from 'node:worker_threads'",
        `const flag = ${JSON.stringify(flagFile)}`,
        'if (!existsSync(flag)) {',
        '  writeFileSync(flag, "1")',
        '  parentPort?.once("message", () => process.exit(42))',
        '} else {',
        `  await import(${JSON.stringify(hostEntryUrl.href)})`,
        '}',
        '',
      ].join('\n'),
    )
    const recovered = await setupWorkerChannel(pathToFileURL(crashOnceWorker), file, root, stores)
    const crashed = await recovered.channel.handler(
      'trace/view',
      { traceId: recovered.traceId },
      new AbortController().signal,
      ownerPeer,
    )
    expect(crashed).toEqual({
      ok: false,
      error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} },
    })
    expect(recovered.workerStore.isRunning()).toBe(false)
    expect(recovered.workerStore.cachedKeys()).toEqual([])
    expect(recovered.channel.activeHoldCount()).toBe(0)

    // Next request on the exact same channel and store respawns the worker and succeeds.
    const retried = await recovered.channel.handler(
      'trace/view',
      { traceId: recovered.traceId },
      new AbortController().signal,
      ownerPeer,
    )
    expect(retried.ok).toBe(true)
    if (retried.ok) {
      expect(await firstUserText(retried.value)).toBe('recovered after crash')
    }
    expect(recovered.workerStore.isRunning()).toBe(true)
    expect(recovered.workerStore.cachedKeys()).toEqual([recovered.traceId])
    recovered.channel.dispose()
    await recovered.workerStore.dispose()

    const cases = [
      [
        'null',
        "import { parentPort } from 'node:worker_threads'; parentPort?.once('message', () => { parentPort?.postMessage(null); });\n",
      ],
      [
        'missing-keys',
        'import { parentPort } from "node:worker_threads"; parentPort?.once("message", msg => { parentPort?.postMessage({ type: "open-done", reqId: msg.reqId }); });\n',
      ],
      [
        'unknown-req-id',
        'import { parentPort } from "node:worker_threads"; parentPort?.once("message", () => { parentPort?.postMessage({ type: "open-done", reqId: 999999, cachedKeys: [] }); });\n',
      ],
      [
        'incomplete-event',
        'import { parentPort } from "node:worker_threads"; parentPort?.on("message", msg => { if (msg.type === "event") { parentPort?.postMessage({ type: "event-ok", reqId: msg.reqId, cachedKeys: [], value: { id: msg.id, kind: "tool_call", seq: 1, ts: 1, payload: {}, source: { file: "0", offset: 0, length: 1, line: 1 } } }); } });\n',
      ],
    ] as const

    for (const [label, script] of cases) {
      const badWorker = join(root, `bad-worker-${label}.mjs`)
      await writeFile(badWorker, script)
      const { workerStore, channel, traceId } = await setupWorkerChannel(pathToFileURL(badWorker), file, root, stores)
      const endpoint = label === 'incomplete-event' ? 'trace/event' : 'trace/view'
      const payload = label === 'incomplete-event' ? { traceId, id: 'ev-1' } : { traceId }
      const failed = await channel.handler(endpoint, payload, new AbortController().signal, ownerPeer)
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
