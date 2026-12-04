import { mkdtemp, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as z from 'zod/mini'
import type { EffectDisposer, HostContext, HostPeer, HostSessionPersistence, RpcHandler } from '../src/host/rpc.ts'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
export const hostEntryUrl = new URL('../src/host/index.ts', import.meta.url)
export const builtHostUrl = pathToFileURL(join(pluginDir, 'dist/host.mjs'))
export const zstdFixture = join(pluginDir, '../../fixtures/sessions/dsh/conformance/plain/session.v4.jsonl.zstd')

export const ownerPeer: HostPeer = { principal: { kind: 'owner' } }

export const openSchema = z.object({ traceId: z.string() })
export const viewSchema = z.object({
  traceId: z.string(),
  trace: z.object({ events: z.array(z.object({ id: z.string(), payload: z.unknown() })) }),
  bytes: z.number(),
})
export const eventSchema = z.object({
  id: z.string(),
  original: z.optional(z.unknown()),
  originalUnavailable: z.optional(z.string()),
})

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

export async function withEstelaRedact<T>(value: string | undefined, run: () => Promise<T>): Promise<T> {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'ESTELA_REDACT')
  const previous = process.env.ESTELA_REDACT
  if (value === undefined) {
    delete process.env.ESTELA_REDACT
  } else {
    process.env.ESTELA_REDACT = value
  }
  try {
    return await run()
  } finally {
    if (had) {
      process.env.ESTELA_REDACT = previous
    } else {
      delete process.env.ESTELA_REDACT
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
