import { appendFile, cp, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { createEstelaCore } from '@rivus/estela-server/core'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import * as z from 'zod/mini'
import { createChannelHost } from '../src/host/channel.ts'
import { encodedEventDetailSchema, encodedTraceViewSchema } from '../src/contract/view-codec.ts'
import { mountHost } from '../src/host/mount.ts'
import { createSessionRegistry } from '../src/host/sessions.ts'
import { createWorkerTraceStore, type WorkerTraceStore } from '../src/host/worker/store-proxy.ts'
import { seedSession } from './seed-session.mjs'
import {
  builtHostUrl,
  bumpMtime,
  createFakeHostContext,
  createTempDirs,
  decodeWorkerEvent,
  decodeWorkerView,
  dshSession,
  firstUserText,
  highEntropyAscii,
  hostEntryUrl,
  openSchema,
  ownerPeer,
  withEnv,
  zstdFixture,
} from './worker-harness.ts'

const temps = createTempDirs()
const stores: WorkerTraceStore[] = []

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map(store => store.dispose()))
  await temps.cleanup()
})

describe('dsh plugin worker TraceStore (#187)', () => {
  it('spawns lazily, loads a 5,500-event zstd session in the worker, reloads originals, and terminates on dispose', async () => {
    const root = await temps.make('dsh-worker-loop-')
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

    // Exercise real worker/runtime.ts inFlightOpens + handleHasCache while cold load is running.
    const coldHandle = await workerStore.open(traceId)
    const cachedDuringLoad = workerStore.isCached?.(traceId)
    await coldHandle.done
    expect(await cachedDuringLoad).toBe(true)
    expect(await workerStore.isCached?.('not-cached-key')).toBe(false)
    coldHandle.release()

    const viewRes = await channel.handler('trace/view', { traceId }, new AbortController().signal, ownerPeer)
    expect(viewRes.ok).toBe(true)
    expect(workerStore.isRunning()).toBe(true)
    expect(workerStore.cachedKeys()).toEqual([traceId])

    if (viewRes.ok) {
      expect(z.safeParse(encodedTraceViewSchema, viewRes.value).success).toBe(true)
      const view = await decodeWorkerView(viewRes.value)
      expect(view.trace.events.length).toBeGreaterThanOrEqual(5_000)
      const firstId = view.trace.events[0]!.id
      const ev = await channel.handler('trace/event', { traceId, id: firstId }, new AbortController().signal, ownerPeer)
      expect(ev.ok).toBe(true)
      if (ev.ok) {
        expect((await decodeWorkerEvent(ev.value)).original).toBeDefined()
      }
    }

    channel.dispose()
    await workerStore.dispose()
    expect(workerStore.isRunning()).toBe(false)
  })

  it('syncs cachedKeys across 3-slot eviction, detects stale files, keeps zstd appends readable, and honors ESTELA_REDACT', async () => {
    const root = await temps.make('dsh-worker-stale-')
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

    const persistence = {
      stat: async (id: string) => {
        if (id === 'zstd') {
          return { location: { kind: 'jsonl' as const, path: zstdFile } }
        }
        const file = files[Number(id)]
        return file ? { location: { kind: 'jsonl' as const, path: file } } : undefined
      },
    }

    await withEnv({ ESTELA_REDACT: undefined }, async () => {
      const harness = createFakeHostContext(persistence)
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
            const decoded = await decodeWorkerView(view.value)
            const decodedText = await firstUserText(view.value)
            expect(decodedText).not.toContain(home)
            expect(decodedText).toContain(`~/file-${index}.ts`)
            if (index === 0) {
              id0 = traceId
              eventId0 = decoded.trace.events[0]!.id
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
        const helloEvent = (await decodeWorkerView(viewZ.value)).trace.events.find(ev =>
          JSON.stringify(ev.payload).includes('hello'),
        )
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
          expect((await decodeWorkerEvent(eventAfterAppend.value)).original).toBeDefined()
        }
      } finally {
        await harness.dispose()
      }
    })

    // With ESTELA_REDACT=0, the worker propagates redacts=false and keeps decoded raw paths intact.
    await withEnv({ ESTELA_REDACT: '0' }, async () => {
      const harness = createFakeHostContext(persistence)
      mountHost(harness.ctx, { workerEntry: hostEntryUrl, workerHome: home })
      try {
        const opened = await harness.call('session/open', { sessionId: '1' })
        expect(opened.ok).toBe(true)
        if (!opened.ok) {
          return
        }
        const { traceId } = z.parse(openSchema, opened.value)
        const view = await harness.call('trace/view', { traceId })
        expect(view.ok).toBe(true)
        if (view.ok) {
          expect(await firstUserText(view.value)).toContain(`${home}/file-1.ts`)
        }
      } finally {
        await harness.dispose()
      }
    })
  })

  it('captures mount-time home for lazy worker redaction even if HOME changes before the first view', async () => {
    const root = await temps.make('dsh-worker-mount-home-')
    const mountHome = join(root, 'mount-time-home')
    const laterHome = join(root, 'later-changed-home')
    await mkdir(mountHome, { recursive: true })
    await mkdir(laterHome, { recursive: true })
    const file = join(mountHome, 'session.v4.jsonl')
    await writeFile(file, dshSession('mount-home', [`secret ${mountHome}/token.txt`], mountHome))

    await withEnv({ ESTELA_REDACT: undefined, HOME: mountHome, USERPROFILE: mountHome }, async () => {
      const harness = createFakeHostContext({
        stat: async () => ({ location: { kind: 'jsonl', path: file } }),
      })
      // Omit workerHome so mountHost must pass core.platform.home captured at mount time.
      mountHost(harness.ctx, { workerEntry: hostEntryUrl })
      try {
        const opened = await harness.call('session/open', { sessionId: 'mount-home' })
        expect(opened.ok).toBe(true)
        if (!opened.ok) {
          return
        }
        const { traceId } = z.parse(openSchema, opened.value)

        // Mutate HOME/USERPROFILE before the lazy worker spawns for the first view.
        process.env.HOME = laterHome
        process.env.USERPROFILE = laterHome

        const view = await harness.call('trace/view', { traceId })
        expect(view.ok).toBe(true)
        if (view.ok) {
          const decoded = await firstUserText(view.value)
          expect(decoded).not.toContain(mountHome)
          expect(decoded).toContain('~/token.txt')
        }
      } finally {
        await harness.dispose()
      }
    })
  })

  it('serves bursts of 40 concurrent cold views past the 32-session window and 3-slot cache without eviction errors', async () => {
    const root = await temps.make('dsh-worker-burst-')
    const count = 40
    const files: string[] = []
    for (let index = 0; index < count; index += 1) {
      const dir = join(root, `b-${index}`)
      await mkdir(dir, { recursive: true })
      const file = join(dir, 'session.v4.jsonl')
      await writeFile(file, dshSession(`burst-${index}`, [`burst message ${index}`], root))
      files.push(file)
    }

    const sessions = new Map<string, { key: string; target: { path: string } }>()
    files.forEach((file, index) => {
      const id = `burst-trace-${index}`
      sessions.set(id, { key: id, target: { path: file } })
    })
    const workerStore = createWorkerTraceStore({
      entryUrl: hostEntryUrl,
      redacts: true,
      home: root,
      resolve: id => sessions.get(id),
    })
    stores.push(workerStore)

    const views = await Promise.all(
      [...sessions.keys()].map(async (traceId, index) => {
        const handle = await workerStore.open(traceId)
        try {
          await handle.done
          const rawView = await workerStore.view(traceId)
          const view = await decodeWorkerView(rawView)
          expect(view.traceId).toBe(traceId)
          expect(await firstUserText(rawView)).toContain(`burst message ${index}`)
          return view
        } finally {
          handle.release()
        }
      }),
    )

    expect(views).toHaveLength(count)
    expect(workerStore.cachedKeys().length).toBeLessThanOrEqual(3)
    await workerStore.dispose()
  })

  it('runs the built dist/host.mjs bundle itself as the worker entry when spawned', async () => {
    const root = await temps.make('dsh-worker-bundle-')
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
        expect(await firstUserText(view.value)).toBe('from built host')
      }
    } finally {
      await harness.dispose()
    }
  })

  it('rejects a changed evicted file with SnapshotChangedError in the worker before reading or parsing it', async () => {
    const root = await temps.make('dsh-worker-stale-evict-')
    const core = createEstelaCore({ redacts: true })
    const files: string[] = []
    const sessions = new Map<
      string,
      { key: string; target: { path: string }; expect: { size: number; mtimeMs: number } }
    >()
    for (let index = 0; index < 4; index += 1) {
      const dir = join(root, `e-${index}`)
      await mkdir(dir, { recursive: true })
      const file = join(dir, 'session.v4.jsonl')
      await writeFile(file, dshSession(`ev-${index}`, [`msg ${index}`], root))
      const info = await core.platform.fs.stat(file, { followSymlinks: true })
      expect(info).toBeDefined()
      const id = `evict-trace-${index}`
      sessions.set(id, { key: id, target: { path: file }, expect: { size: info!.size, mtimeMs: info!.mtimeMs } })
      files.push(file)
    }

    const workerStore = createWorkerTraceStore({
      entryUrl: hostEntryUrl,
      redacts: true,
      home: root,
      resolve: id => sessions.get(id),
    })
    stores.push(workerStore)

    // Load 4 sessions so evict-trace-0 is evicted from the worker's 3-slot cache.
    let ev0Id = ''
    for (let index = 0; index < 4; index += 1) {
      const id = `evict-trace-${index}`
      const handle = await workerStore.open(id)
      await handle.done
      const decoded = await decodeWorkerView(await workerStore.view(id))
      if (index === 0) {
        ev0Id = decoded.trace.events[0]!.id
      }
      handle.release()
    }

    // Overwrite evicted file 0 with unparseable garbage and bump mtime: if the worker reads the file
    // before checking expect, the adapter throws a format/parse error rather than SnapshotChangedError.
    await writeFile(files[0]!, 'not valid dsh jsonl at all\n')
    await bumpMtime(files[0]!, 5000)

    await expect(workerStore.event('evict-trace-0', ev0Id)).rejects.toMatchObject({ name: 'SnapshotChangedError' })
    const reopen = await workerStore.open('evict-trace-0')
    await expect(reopen.done).rejects.toMatchObject({ name: 'SnapshotChangedError' })
    reopen.release()
    await workerStore.dispose()
  })

  it('keeps incompressible high-entropy views within 12 MB and gzip-encodes large event originals off-thread', async () => {
    const root = await temps.make('dsh-worker-entropy-')
    const entropyFile = join(root, 'entropy', 'session.v4.jsonl')
    await mkdir(dirname(entropyFile), { recursive: true })
    // 2,750 x 4,096-byte high-entropy printable strings (~11.7 MB JSON) would exceed 12 MB if gzip+base64 encoded.
    const entropyLines = [
      JSON.stringify({ type: 'session', version: 4, id: 'ent', createdAt: 1767225600000, cwd: root }),
    ]
    for (let index = 0; index < 2_750; index += 1) {
      const text = highEntropyAscii(4_096)
      entropyLines.push(
        JSON.stringify({
          type: 'user/message',
          seq: index + 1,
          time: 1767225601000 + index,
          data: { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' }, id: `u-ent-${index}` },
        }),
      )
    }
    await writeFile(entropyFile, `${entropyLines.join('\n')}\n`)

    const bigEventFile = join(root, 'big-event', 'session.v4.jsonl')
    await mkdir(dirname(bigEventFile), { recursive: true })
    const hugeStream = Array.from({ length: 1_200 }, (_, i) => ({
      type: 'text-delta',
      time: 1767225601000 + i,
      text: `chunk-${i} repeated streaming token payload `,
    }))
    await writeFile(
      bigEventFile,
      [
        JSON.stringify({ type: 'session', version: 4, id: 'big-ev', createdAt: 1767225600000, cwd: root }),
        JSON.stringify({
          type: 'assistant/message',
          seq: 1,
          time: 1767225601000,
          data: {
            turn: 1,
            step: 1,
            stream: hugeStream,
            message: {
              id: 'm-big',
              role: 'assistant',
              content: [{ type: 'text', text: 'streamed reply' }],
              source: { kind: 'model', provider: 'test', model: 'test-model' },
            },
          },
        }),
      ].join('\n') + '\n',
    )

    const harness = createFakeHostContext({
      stat: async id =>
        id === 'ent'
          ? { location: { kind: 'jsonl', path: entropyFile } }
          : { location: { kind: 'jsonl', path: bigEventFile } },
    })
    mountHost(harness.ctx, { workerEntry: hostEntryUrl, workerHome: root })
    try {
      const openEnt = await harness.call('session/open', { sessionId: 'ent' })
      expect(openEnt.ok).toBe(true)
      if (openEnt.ok) {
        const viewEnt = await harness.call('trace/view', openEnt.value)
        expect(viewEnt.ok).toBe(true)
        if (viewEnt.ok) {
          // High-entropy strings inflate under gzip+base64 -> must take the raw fallback and stay <= 12 MB.
          expect(z.safeParse(encodedTraceViewSchema, viewEnt.value).success).toBe(false)
          expect(Buffer.byteLength(JSON.stringify(viewEnt), 'utf8')).toBeLessThanOrEqual(12 * 1000 * 1000)
          const decoded = await decodeWorkerView(viewEnt.value)
          expect(decoded.trace.events.length).toBe(2_750)
        }
      }

      const openBig = await harness.call('session/open', { sessionId: 'big' })
      expect(openBig.ok).toBe(true)
      if (openBig.ok) {
        const { traceId } = z.parse(openSchema, openBig.value)
        const viewBig = await harness.call('trace/view', { traceId })
        expect(viewBig.ok).toBe(true)
        if (viewBig.ok) {
          const evId = (await decodeWorkerView(viewBig.value)).trace.events[0]!.id
          const evRes = await harness.call('trace/event', { traceId, id: evId })
          expect(evRes.ok).toBe(true)
          if (evRes.ok) {
            expect(z.safeParse(encodedEventDetailSchema, evRes.value).success).toBe(true)
            const decodedEv = await decodeWorkerEvent(evRes.value)
            expect(JSON.stringify(decodedEv.original)).toContain('chunk-1199')
          }
        }
      }
    } finally {
      await harness.dispose()
    }
  })
})
