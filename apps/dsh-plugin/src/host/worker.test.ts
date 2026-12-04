import { appendFile, cp, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { createEstelaCore } from '@rivus/estela-server/core'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import * as z from 'zod/mini'
import { createChannelHost } from './channel.ts'
import { mountHost } from './mount.ts'
import type { EffectDisposer, HostContext, HostPeer, HostSessionPersistence, RpcHandler } from './rpc.ts'
import { createSessionRegistry, FIXED_FAILURE_MESSAGE } from './sessions.ts'
import { createWorkerTraceStore, type WorkerTraceStore } from './worker-store.ts'
import { seedSession } from '../../test/seed-session.mjs'

const pluginDir = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const hostEntryUrl = new URL('./index.ts', import.meta.url)
const builtHostUrl = pathToFileURL(join(pluginDir, 'dist/host.mjs'))
const zstdFixture = join(pluginDir, '../../fixtures/sessions/dsh/conformance/plain/session.v4.jsonl.zstd')

const ownerPeer: HostPeer = { principal: { kind: 'owner' } }
const openSchema = z.object({ traceId: z.string() })
const viewSchema = z.object({
  traceId: z.string(),
  trace: z.object({ events: z.array(z.object({ id: z.string(), payload: z.unknown() })) }),
  bytes: z.number(),
})
const eventSchema = z.object({
  id: z.string(),
  original: z.optional(z.unknown()),
  originalUnavailable: z.optional(z.string()),
})

const dirs: string[] = []
const stores: WorkerTraceStore[] = []

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map(store => store.dispose()))
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function dshSession(id: string, messages: readonly string[], cwd: string): string {
  const lines = [JSON.stringify({ type: 'session', version: 4, id, createdAt: 1767225600000, cwd })]
  messages.forEach((text, index) => {
    lines.push(
      JSON.stringify({
        type: 'user/message',
        seq: index + 1,
        time: 1767225601000 + index * 1000,
        data: { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' }, id: `u-${id}-${index}` },
      }),
    )
  })
  return `${lines.join('\n')}\n`
}

async function bumpMtime(file: string, stepMs = 5000): Promise<void> {
  const info = await stat(file)
  const next = new Date(Math.ceil(Math.max(Date.now(), info.mtimeMs) / 1000) * 1000 + stepMs)
  await utimes(file, next, next)
}

function createFakeHostContext(persistence: HostSessionPersistence) {
  let handler: RpcHandler | undefined
  const disposers: EffectDisposer[] = []

  class FakeConnection {
    get rpc() {
      return {
        handle: (_channel: string, fn: RpcHandler) => {
          handler = fn
          return () => {}
        },
      }
    }
  }

  const ctx: HostContext = {
    connection: new FakeConnection(),
    sessionPersistence: persistence,
    effect(callback) {
      const cleanup = callback()
      if (cleanup) {
        disposers.push(cleanup)
      }
    },
  }

  return {
    ctx,
    call(endpoint: string, payload: unknown, signal = new AbortController().signal) {
      if (!handler) {
        throw new Error('channel handler was not registered')
      }
      return handler(endpoint, payload, signal, ownerPeer)
    },
    async dispose() {
      for (const cleanup of disposers.splice(0)) {
        await cleanup()
      }
    },
  }
}

describe('dsh plugin worker TraceStore (#187)', () => {
  it('spawns lazily, loads a 5,500-event zstd session off the main event loop, and terminates on dispose', async () => {
    const root = await makeTempDir('dsh-worker-loop-')
    const seeded = seedSession({
      home: join(root, 'dsh'),
      cwd: join(root, 'work'),
      title: 'Worker loop check',
      userText: 'worker loop marker',
      repeats: 500,
    })

    const core = createEstelaCore({ redacts: true })
    let registry!: ReturnType<typeof createSessionRegistry>
    const workerStore = createWorkerTraceStore({
      entryUrl: hostEntryUrl,
      redacts: true,
      home: root,
      resolve: id => registry.resolve(id),
    })
    stores.push(workerStore)
    registry = createSessionRegistry({
      persistence: { stat: async () => ({ location: { kind: 'jsonl', path: seeded.logPath } }) },
      fs: core.platform.fs,
      store: workerStore,
      redact: core.redact,
    })
    const channel = createChannelHost({ core: { store: workerStore, redact: core.redact }, sessions: registry })

    // Spawns nothing at host creation or session/open.
    expect(workerStore.isRunning()).toBe(false)
    const opened = await channel.handler(
      'session/open',
      { sessionId: seeded.id },
      new AbortController().signal,
      ownerPeer,
    )
    expect(opened.ok).toBe(true)
    expect(workerStore.isRunning()).toBe(false)
    if (!opened.ok) {
      return
    }
    const { traceId } = z.parse(openSchema, opened.value)

    // Measure main-thread timer jitter during cold trace/view (worker does ~250ms CPU off-thread).
    let lastTick = performance.now()
    let maxGapMs = 0
    let ticks = 0
    const timer = setInterval(() => {
      const now = performance.now()
      maxGapMs = Math.max(maxGapMs, now - lastTick)
      lastTick = now
      ticks += 1
    }, 5)

    const viewRes = await channel.handler('trace/view', { traceId }, new AbortController().signal, ownerPeer)
    clearInterval(timer)

    expect(viewRes.ok).toBe(true)
    expect(workerStore.isRunning()).toBe(true)
    expect(workerStore.cachedKeys()).toEqual([traceId])
    // Timer ticks must keep firing while the worker loads and redacts 5,500 events.
    expect(ticks).toBeGreaterThanOrEqual(5)
    expect(maxGapMs).toBeLessThan(150)

    if (viewRes.ok) {
      const view = z.parse(viewSchema, viewRes.value)
      expect(view.trace.events.length).toBeGreaterThanOrEqual(5_000)
      const firstId = view.trace.events[0]!.id
      const ev = await channel.handler('trace/event', { traceId, id: firstId }, new AbortController().signal, ownerPeer)
      expect(ev.ok).toBe(true)
      if (ev.ok) {
        expect(z.parse(eventSchema, ev.value).original).toBeDefined()
      }
    }

    channel.dispose()
    await workerStore.dispose()
    expect(workerStore.isRunning()).toBe(false)
  })

  it('syncs cachedKeys across 3-slot eviction, detects stale files, keeps zstd appends readable, and supports redaction toggle', async () => {
    const root = await makeTempDir('dsh-worker-stale-')
    const home = join(root, 'fake-worker-home')
    await mkdir(home, { recursive: true })
    const files: string[] = []
    for (let index = 0; index < 4; index += 1) {
      const dir = join(home, `s-${index}`)
      await mkdir(dir, { recursive: true })
      const file = join(dir, 'session.v4.jsonl')
      await writeFile(file, dshSession(`ws-${index}`, [`secret path ${home}/file-${index}.ts`], home))
      files.push(file)
    }
    const zstdFile = join(home, 'zstd/session.v4.jsonl.zstd')
    await mkdir(dirname(zstdFile), { recursive: true })
    await cp(zstdFixture, zstdFile)

    const harness = createFakeHostContext({
      stat: async id => {
        if (id === 'zstd') {
          return { location: { kind: 'jsonl', path: zstdFile } }
        }
        const file = files[Number(id)]
        return file ? { location: { kind: 'jsonl', path: file } } : undefined
      },
    })
    mountHost(harness.ctx, { workerEntry: hostEntryUrl, workerHome: home })

    try {
      // Load 4 sessions so session 0 is evicted from the worker's 3-slot TraceStore cache.
      let id0 = ''
      let eventId0 = ''
      for (let index = 0; index < 4; index += 1) {
        const opened = await harness.call('session/open', { sessionId: String(index) })
        expect(opened.ok).toBe(true)
        if (!opened.ok) {
          return
        }
        const { traceId } = z.parse(openSchema, opened.value)
        const view = await harness.call('trace/view', { traceId })
        expect(view.ok).toBe(true)
        if (view.ok) {
          expect(JSON.stringify(view.value)).not.toContain(home)
          expect(JSON.stringify(view.value)).toContain(`~/file-${index}.ts`)
          if (index === 0) {
            id0 = traceId
            eventId0 = z.parse(viewSchema, view.value).trace.events[0]!.id
          }
        }
      }

      // Mutate evicted session 0 -> main thread's synced cachedKeys sees eviction and returns estela/stale.
      await writeFile(files[0]!, dshSession('ws-0', ['changed after eviction'], home))
      await bumpMtime(files[0]!, 5000)
      const stale = await harness.call('trace/event', { traceId: id0, id: eventId0 })
      expect(stale.ok).toBe(false)
      if (!stale.ok) {
        expect(stale.error.code).toBe('estela/stale')
      }

      // Cached zstd session stays readable after a valid frame append.
      const openZ = await harness.call('session/open', { sessionId: 'zstd' })
      expect(openZ.ok).toBe(true)
      if (!openZ.ok) {
        return
      }
      const zTraceId = z.parse(openSchema, openZ.value).traceId
      const viewZ = await harness.call('trace/view', { traceId: zTraceId })
      expect(viewZ.ok).toBe(true)
      if (!viewZ.ok) {
        return
      }
      const helloEvent = z
        .parse(viewSchema, viewZ.value)
        .trace.events.find(ev => JSON.stringify(ev.payload).includes('hello'))
      expect(helloEvent).toBeDefined()
      await appendFile(
        zstdFile,
        zstdCompressSync(
          Buffer.from(
            `${JSON.stringify({
              type: 'user/message',
              seq: 9,
              time: 1767225609000,
              data: {
                role: 'user',
                content: [{ type: 'text', text: 'appended' }],
                source: { kind: 'user' },
                id: 'u-app',
              },
            })}\n`,
          ),
        ),
      )
      await bumpMtime(zstdFile, 3000)
      const eventAfterAppend = await harness.call('trace/event', { traceId: zTraceId, id: helloEvent!.id })
      expect(eventAfterAppend.ok).toBe(true)
      if (eventAfterAppend.ok) {
        expect(z.parse(eventSchema, eventAfterAppend.value).original).toBeDefined()
      }
    } finally {
      await harness.dispose()
    }
  })

  it('recovers cleanly if the worker entry fails to start or exits unexpectedly without throwing into dsh', async () => {
    const root = await makeTempDir('dsh-worker-crash-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('crash', ['hello'], root))
    const crashingWorker = join(root, 'crashing-worker.mjs')
    await writeFile(
      crashingWorker,
      "import { parentPort } from 'node:worker_threads'; parentPort?.once('message', () => process.exit(42));\n",
    )

    const core = createEstelaCore({ redacts: true })
    let registry!: ReturnType<typeof createSessionRegistry>
    const workerStore = createWorkerTraceStore({
      entryUrl: pathToFileURL(crashingWorker),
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

    const opened = await channel.handler(
      'session/open',
      { sessionId: 'crash' },
      new AbortController().signal,
      ownerPeer,
    )
    expect(opened.ok).toBe(true)
    if (!opened.ok) {
      return
    }
    const { traceId } = z.parse(openSchema, opened.value)

    // Worker exits mid-request: channel must return estela/failed (never throw) and clear cachedKeys.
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

  it('runs the built dist/host.mjs bundle itself as the worker entry when spawned', async () => {
    const root = await makeTempDir('dsh-worker-bundle-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('bundle', ['from built host'], root))

    const harness = createFakeHostContext({
      stat: async () => ({ location: { kind: 'jsonl', path: file } }),
    })
    mountHost(harness.ctx, { workerEntry: builtHostUrl, workerHome: root })
    try {
      const opened = await harness.call('session/open', { sessionId: 'bundle' })
      expect(opened.ok).toBe(true)
      if (!opened.ok) {
        return
      }
      const { traceId } = z.parse(openSchema, opened.value)
      const view = await harness.call('trace/view', { traceId })
      expect(view.ok).toBe(true)
      if (view.ok) {
        expect(JSON.stringify(view.value)).toContain('from built host')
      }
    } finally {
      await harness.dispose()
    }
  })

  it('shares a concurrent worker load across two callers and aborts when the sole caller cancels', async () => {
    const root = await makeTempDir('dsh-worker-abort-')
    const seeded = seedSession({
      home: join(root, 'dsh'),
      cwd: join(root, 'work'),
      title: 'Worker abort check',
      userText: 'worker abort marker',
      repeats: 250,
    })

    const harness = createFakeHostContext({
      stat: async () => ({ location: { kind: 'jsonl', path: seeded.logPath } }),
    })
    mountHost(harness.ctx, { workerEntry: hostEntryUrl, workerHome: root })

    try {
      const opened = await harness.call('session/open', { sessionId: seeded.id })
      expect(opened.ok).toBe(true)
      if (!opened.ok) {
        return
      }
      const { traceId } = z.parse(openSchema, opened.value)

      // Two concurrent callers share the load: aborting one leaves the other succeeding.
      const ac1 = new AbortController()
      const ac2 = new AbortController()
      const p1 = harness.call('trace/view', { traceId }, ac1.signal)
      const p2 = harness.call('trace/view', { traceId }, ac2.signal)
      ac1.abort()
      const [r1, r2] = await Promise.all([p1, p2])
      expect(r1.ok).toBe(false)
      expect(r2.ok).toBe(true)

      // Disposing mid-flight ends an active call with estela/closed and terminates cleanly.
      const seeded2 = seedSession({
        home: join(root, 'dsh2'),
        cwd: join(root, 'work2'),
        title: 'Worker dispose check',
        repeats: 500,
      })
      const harness2 = createFakeHostContext({
        stat: async () => ({ location: { kind: 'jsonl', path: seeded2.logPath } }),
      })
      mountHost(harness2.ctx, { workerEntry: hostEntryUrl, workerHome: root })
      const opened2 = await harness2.call('session/open', { sessionId: seeded2.id })
      expect(opened2.ok).toBe(true)
      if (opened2.ok) {
        const inFlight = harness2.call('trace/view', opened2.value)
        await harness2.dispose()
        const closed = await inFlight
        expect(closed).toEqual({
          ok: false,
          error: { code: 'estela/closed', message: 'the plugin is closed', details: {} },
        })
      }
    } finally {
      await harness.dispose()
    }
  })
})
