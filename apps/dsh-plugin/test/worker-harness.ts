import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createEstelaCore } from '@rivus/estela-server/core'
import { expect } from 'vite-plus/test'
import * as z from 'zod/mini'
import { decodeEventDetail, decodeTraceView } from '../src/contract/view-codec.ts'
import { createChannelHost } from '../src/host/channel.ts'
import type { EffectDisposer, HostContext, HostPeer, HostSessionPersistence, RpcHandler } from '../src/host/rpc.ts'
import { createSessionRegistry } from '../src/host/sessions.ts'
import { createWorkerTraceStore, type WorkerTraceStore } from '../src/host/worker/store-proxy.ts'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
export const hostEntryUrl = new URL('../src/host/index.ts', import.meta.url)
export const builtHostUrl = pathToFileURL(join(pluginDir, 'dist/host.mjs'))
export const zstdFixture = join(pluginDir, '../../fixtures/sessions/dsh/conformance/plain/session.v4.jsonl.zstd')

export const ownerPeer: HostPeer = { principal: { kind: 'owner' } }

export const openSchema = z.object({ traceId: z.string() })
const viewSchema = z.object({
  traceId: z.string(),
  trace: z.object({
    events: z.array(z.object({ id: z.string(), kind: z.string(), payload: z.unknown() })),
  }),
  bytes: z.number(),
})
const eventSchema = z.object({
  id: z.string(),
  original: z.optional(z.unknown()),
  originalUnavailable: z.optional(z.string()),
})

const userPayloadSchema = z.looseObject({ text: z.string() })

/** Decodes a worker `trace/view` payload (gzip-base64 or raw) through the client codec. */
export async function decodeWorkerView(viewValue: unknown) {
  return z.parse(viewSchema, await decodeTraceView(viewValue))
}

/** Decodes a worker `trace/event` payload (gzip-base64 or raw) through the client codec. */
export async function decodeWorkerEvent(eventValue: unknown) {
  return z.parse(eventSchema, await decodeEventDetail(eventValue))
}

/** Extracts the decoded text of the first `user` event from a `trace/view` response value. */
export async function firstUserText(viewValue: unknown): Promise<string> {
  const view = await decodeWorkerView(viewValue)
  const userEvent = view.trace.events.find(ev => ev.kind === 'user')
  if (!userEvent) {
    throw new Error('expected at least one user event in trace view')
  }
  return z.parse(userPayloadSchema, userEvent.payload).text
}

const HIGH_ENTROPY_ALPHABET =
  "!#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~"

/** Generates unescaped printable ASCII with ~6.5 bits/char so gzip+base64 inflates past raw JSON. */
export function highEntropyAscii(length: number): string {
  const bytes = randomBytes(length)
  let out = ''
  for (let index = 0; index < length; index += 1) {
    out += HIGH_ENTROPY_ALPHABET[bytes[index]! % HIGH_ENTROPY_ALPHABET.length]
  }
  return out
}

export function createTempDirs() {
  const dirs: string[] = []
  return {
    async make(prefix: string): Promise<string> {
      const dir = await mkdtemp(join(tmpdir(), prefix))
      dirs.push(dir)
      return dir
    },
    async cleanup(): Promise<void> {
      await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
    },
  }
}

export function dshSession(id: string, messages: readonly string[], cwd: string): string {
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

export async function bumpMtime(file: string, stepMs = 5000): Promise<void> {
  const info = await stat(file)
  const next = new Date(Math.ceil(Math.max(Date.now(), info.mtimeMs) / 1000) * 1000 + stepMs)
  await utimes(file, next, next)
}

export async function withEnv<T>(overrides: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  const saved = new Map<string, { had: boolean; value: string | undefined }>()
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, { had: Object.prototype.hasOwnProperty.call(process.env, key), value: process.env[key] })
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  try {
    return await run()
  } finally {
    for (const [key, entry] of saved) {
      if (entry.had) {
        process.env[key] = entry.value
      } else {
        delete process.env[key]
      }
    }
  }
}

interface FakeHostOptions {
  readonly onUnregister?: () => void | Promise<void>
}

export function createFakeHostContext(persistence: HostSessionPersistence, options: FakeHostOptions = {}) {
  let handler: RpcHandler | undefined
  const disposers: EffectDisposer[] = []

  class FakeConnection {
    get rpc() {
      return {
        handle: (_channel: string, fn: RpcHandler) => {
          handler = fn
          return () => options.onUnregister?.()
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

export async function setupWorkerChannel(entryUrl: URL, file: string, root: string, stores: WorkerTraceStore[]) {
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
