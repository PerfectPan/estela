import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { REPORT_DATA_PLACEHOLDER, REPORT_ELEMENT_ID } from '@rivus/estela-core'
import { createEstelaCore, type EstelaCore } from '@rivus/estela-server/core'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import * as z from 'zod/mini'
import { reportExportPayloadSchema } from '../contract/channel.ts'
import { createChannelHost } from './channel.ts'
import { mountHost } from './mount.ts'
import type {
  EffectDisposer,
  HostContext,
  HostPeer,
  HostSessionPersistence,
  RpcHandler,
  RpcHandlerResult,
} from './rpc.ts'
import { createSessionRegistry, FIXED_FAILURE_MESSAGE } from './sessions.ts'

const FAKE_USER = 'fake-dsh-report-user'
const SECRET_TOKEN = 'sk-abcdefghijklmnop'
const processHome = homedir()
const ownerPeer: HostPeer = { principal: { kind: 'owner' } }
const TEST_SHELL = `<!doctype html><html><head><title>Estela</title></head><body><div id="app"></div>${REPORT_DATA_PLACEHOLDER}<script type="module"></script></body></html>`
const dirs: string[] = []

const openValueSchema = z.object({ traceId: z.string() })
const reportJsonSchema = z.object({
  trace: z.object({
    session: z.object({ id: z.string(), cwd: z.optional(z.string()) }),
    events: z.array(z.looseObject({ id: z.string() })),
  }),
  events: z.array(z.looseObject({ id: z.string(), original: z.optional(z.unknown()) })),
  total: z.number(),
  truncated: z.boolean(),
  locale: z.optional(z.enum(['en', 'zh-CN'])),
})

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function makeTempHome(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-report-'))
  dirs.push(root)
  const home = join(root, FAKE_USER)
  await mkdir(home, { recursive: true })
  return home
}

async function bumpMtime(file: string, stepMs = 5000): Promise<void> {
  const info = await stat(file)
  const next = new Date(Math.ceil(Math.max(Date.now(), info.mtimeMs) / 1000) * 1000 + stepMs)
  await utimes(file, next, next)
}

function dshSessionText(id: string, prompt: string, cwd: string): string {
  return [
    JSON.stringify({ type: 'session', version: 4, id, createdAt: 1767225600000, cwd }),
    JSON.stringify({
      type: 'user/message',
      seq: 1,
      time: 1767225601000,
      data: { role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'user' }, id: `u-${id}` },
    }),
  ].join('\n')
}

function makePlatform(home: string, env: Record<string, string> = {}): EstelaCore['platform'] {
  const base = createEstelaCore({ redacts: false }).platform
  return { ...base, home, env }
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
    call(
      endpoint: string,
      payload: unknown,
      options: { signal?: AbortSignal; peer?: HostPeer | undefined } = {},
    ): Promise<RpcHandlerResult> {
      if (!handler) {
        throw new Error('channel handler was not registered')
      }
      const peer = 'peer' in options ? options.peer : ownerPeer
      return handler(endpoint, payload, options.signal ?? new AbortController().signal, peer)
    },
    async dispose() {
      for (const cleanup of disposers.splice(0)) {
        await cleanup()
      }
    },
  }
}

function extractReportJson(html: string): unknown {
  const prefix = `<script type="application/json" id="${REPORT_ELEMENT_ID}">`
  const start = html.indexOf(prefix)
  expect(start).toBeGreaterThan(-1)
  const end = html.indexOf('</script>', start + prefix.length)
  expect(end).toBeGreaterThan(start)
  return JSON.parse(html.slice(start + prefix.length, end))
}

describe('dsh host trace/report endpoint', () => {
  it('always redacts reports even with ESTELA_REDACT=0, caches the report shell lazily, and writes nothing to disk', async () => {
    const home = await makeTempHome()
    const file = join(home, 'session.v4.jsonl')
    const prompt = `Read ${home}/secret.txt and ${processHome}/.ssh/id_rsa using ${SECRET_TOKEN} and price $& $$`
    await writeFile(file, `${dshSessionText('sess-redact', prompt, join(home, 'work'))}\n`)
    const filesBefore = (await readdir(home)).toSorted()

    const readShell = vi.fn<() => Promise<string>>(async () => TEST_SHELL)
    const harness = createFakeHostContext({
      stat: async id => (id === 's1' ? { location: { kind: 'jsonl', path: file } } : undefined),
    })
    mountHost(harness.ctx, {
      platform: makePlatform(home, { ESTELA_REDACT: '0' }),
      readReportShell: readShell,
    })

    const opened = await harness.call('session/open', { sessionId: 's1' })
    expect(opened.ok).toBe(true)
    if (!opened.ok) {
      return
    }
    const { traceId } = z.parse(openValueSchema, opened.value)

    // View is unredacted under ESTELA_REDACT=0, and the report shell has not been read yet.
    const jsonHome = JSON.stringify(home).slice(1, -1)
    const jsonProcessHome = JSON.stringify(processHome).slice(1, -1)
    const view = await harness.call('trace/view', { traceId })
    expect(view.ok).toBe(true)
    if (view.ok) {
      expect(JSON.stringify(view.value)).toContain(SECRET_TOKEN)
      expect(JSON.stringify(view.value)).toContain(jsonHome)
    }
    expect(readShell).not.toHaveBeenCalled()

    // Exported report MUST still redact both platform home, process home, and known tokens.
    const exported = await harness.call('trace/report', { traceId, locale: 'zh-CN' })
    expect(exported.ok).toBe(true)
    if (!exported.ok) {
      return
    }
    const payload = z.parse(reportExportPayloadSchema, exported.value)
    expect(payload.filename).toBe('estela-report-sess-redact.html')
    expect(payload.truncated).toBe(false)
    expect(payload.events).toBe(payload.total)
    expect(payload.events).toBeGreaterThan(0)
    expect(payload.html).not.toContain(REPORT_DATA_PLACEHOLDER)
    expect(payload.html).not.toContain(home)
    expect(payload.html).not.toContain(jsonHome)
    expect(payload.html).not.toContain(FAKE_USER)
    expect(payload.html).not.toContain(processHome)
    expect(payload.html).not.toContain(jsonProcessHome)
    expect(payload.html).not.toContain(SECRET_TOKEN)
    expect(payload.html).toContain('~/secret.txt')
    expect(payload.html).toContain('price $& $$')

    const embedded = z.parse(reportJsonSchema, extractReportJson(payload.html))
    expect(embedded.locale).toBe('zh-CN')
    expect(embedded.events.length).toBe(payload.events)
    expect(embedded.events[0]?.original).toBeDefined()

    // Second report call reuses the cached shell template without reading it again.
    const second = await harness.call('trace/report', { traceId })
    expect(second.ok).toBe(true)
    expect(readShell).toHaveBeenCalledTimes(1)

    // Nothing written to disk.
    expect((await readdir(home)).toSorted()).toEqual(filesBefore)
    await harness.dispose()
  })

  it('enforces owner-only, bad-request, unknown-trace, stale, aborted, disposed, and shell-failure guards', async () => {
    const home = await makeTempHome()
    const files: string[] = []
    for (let index = 0; index < 4; index += 1) {
      const dir = join(home, `s-${index}`)
      await mkdir(dir, { recursive: true })
      const file = join(dir, 'session.v4.jsonl')
      await writeFile(file, `${dshSessionText(`r-${index}`, `msg ${index}`, home)}\n`)
      files.push(file)
    }

    let failShellOnce = true
    const readShell = vi.fn<() => Promise<string>>(async () => {
      if (failShellOnce) {
        failShellOnce = false
        throw new Error(`ENOENT: no such file ${home}/report-shell.html`)
      }
      return TEST_SHELL
    })

    const platform = makePlatform(home)
    let registry!: ReturnType<typeof createSessionRegistry>
    const core = createEstelaCore({ platform, redacts: true, resolve: id => registry.resolve(id) })
    registry = createSessionRegistry({
      persistence: {
        stat: async id => {
          const file = files[Number(id)]
          return file ? { location: { kind: 'jsonl', path: file } } : undefined
        },
      },
      fs: core.platform.fs,
      store: core.store,
      redact: core.redact,
    })
    const channel = createChannelHost({ core, sessions: registry, readReportShell: readShell })
    const signal = new AbortController().signal

    // Forbidden for non-owner peer.
    const forbidden = await channel.handler('trace/report', { traceId: 'x' }, signal, {
      principal: { kind: 'guest' },
    })
    expect(forbidden).toEqual({
      ok: false,
      error: { code: 'estela/forbidden', message: 'only the owner may read sessions', details: {} },
    })

    // Bad-request payloads.
    for (const bad of [{}, { traceId: '' }, { traceId: 'ok', locale: 'fr' }, { traceId: 'bad\nid' }]) {
      const res = await channel.handler('trace/report', bad, signal, ownerPeer)
      expect(res.ok).toBe(false)
      if (!res.ok) {
        expect(res.error.code).toBe('estela/bad-request')
        expect(res.error.details).toEqual({})
      }
    }

    // Unknown trace id.
    const unknown = await channel.handler('trace/report', { traceId: 'not-issued' }, signal, ownerPeer)
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) {
      expect(unknown.error.code).toBe('estela/unknown-trace')
    }
    expect(readShell).not.toHaveBeenCalled()

    // Open and load 4 sessions so session 0 is evicted from the 3-slot TraceStore cache.
    let trace0 = ''
    let trace3 = ''
    for (let index = 0; index < 4; index += 1) {
      const opened = await channel.handler('session/open', { sessionId: String(index) }, signal, ownerPeer)
      expect(opened.ok).toBe(true)
      if (!opened.ok) {
        return
      }
      const { traceId } = z.parse(openValueSchema, opened.value)
      await channel.handler('trace/view', { traceId }, signal, ownerPeer)
      if (index === 0) {
        trace0 = traceId
      }
      if (index === 3) {
        trace3 = traceId
      }
    }

    // Transient shell load error must not leak filesystem path and must not poison cache.
    const shellErr = await channel.handler('trace/report', { traceId: trace3 }, signal, ownerPeer)
    expect(shellErr.ok).toBe(false)
    if (!shellErr.ok) {
      expect(shellErr.error.code).toBe('estela/failed')
      expect(shellErr.error.message).toBe('the report template could not be loaded')
      expect(shellErr.error.message).not.toContain(home)
    }

    // Next call recovers once the shell loads.
    const ok = await channel.handler('trace/report', { traceId: trace3, locale: 'en' }, signal, ownerPeer)
    expect(ok.ok).toBe(true)

    // Pre-aborted signal fails with fixed message.
    const aborted = new AbortController()
    aborted.abort()
    const abortedRes = await channel.handler('trace/report', { traceId: trace3 }, aborted.signal, ownerPeer)
    expect(abortedRes).toEqual({
      ok: false,
      error: { code: 'estela/failed', message: FIXED_FAILURE_MESSAGE, details: {} },
    })

    // Evicted session mutated on disk -> estela/stale.
    await writeFile(files[0]!, `${dshSessionText('r-0', 'mutated', home)}\n`)
    await bumpMtime(files[0]!, 5000)
    const stale = await channel.handler('trace/report', { traceId: trace0 }, signal, ownerPeer)
    expect(stale.ok).toBe(false)
    if (!stale.ok) {
      expect(stale.error.code).toBe('estela/stale')
    }

    // Disposed channel -> estela/closed.
    channel.dispose()
    const closed = await channel.handler('trace/report', { traceId: trace3 }, signal, ownerPeer)
    expect(closed).toEqual({
      ok: false,
      error: { code: 'estela/closed', message: 'the plugin is closed', details: {} },
    })
  })
})
