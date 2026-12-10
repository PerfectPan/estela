import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createEstelaCore } from '@rivus/estela-server/core'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import * as z from 'zod/mini'
import { decodeTraceViewOrDelta, isTraceViewAppend, isTraceViewResult } from '../src/contract/view-codec.ts'
import { createSessionRegistry } from '../src/host/sessions.ts'
import type { WorkerTraceStore } from '../src/host/worker-store.ts'
import {
  bumpMtime,
  createTempDirs,
  dshSession,
  hostEntryUrl,
  openSchema,
  ownerPeer,
  setupWorkerChannel,
} from './worker-harness.ts'

const temps = createTempDirs()
const stores: WorkerTraceStore[] = []

afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.dispose()))
  await temps.cleanup()
})

describe('dsh plugin worker incremental delta and subagent stamp', () => {
  it('returns a compact TraceViewAppend delta on tail append and falls back to full view on rewrite', async () => {
    const root = await temps.make('dsh-worker-delta-')
    const file = join(root, 'session.v4.jsonl')
    await writeFile(file, dshSession('s-delta', ['turn one'], root))

    const { channel, traceId: id1 } = await setupWorkerChannel(hostEntryUrl, file, root, stores)
    const signal = new AbortController().signal

    const firstRes = await channel.handler('trace/view', { traceId: id1 }, signal, ownerPeer)
    expect(firstRes.ok).toBe(true)
    const first = await decodeTraceViewOrDelta(firstRes.ok ? firstRes.value : {})
    expect(isTraceViewResult(first)).toBe(true)
    if (!isTraceViewResult(first)) {
      return
    }
    expect(first.trace.events).toHaveLength(1)

    // Tail append -> session/open rotates traceId -> trace/view with sinceTraceId returns TraceViewAppend.
    await appendFile(
      file,
      `${JSON.stringify({
        type: 'user/message',
        seq: 2,
        time: 1767225602000,
        data: { role: 'user', content: [{ type: 'text', text: 'turn two' }], source: { kind: 'user' }, id: 'u-2' },
      })}\n`,
    )
    await bumpMtime(file, 5000)

    const open2 = await channel.handler('session/open', { sessionId: 's' }, signal, ownerPeer)
    expect(open2.ok).toBe(true)
    const { traceId: id2 } = z.parse(openSchema, open2.ok ? open2.value : {})
    expect(id2).not.toBe(id1)

    const deltaRes = await channel.handler('trace/view', { traceId: id2, sinceTraceId: id1 }, signal, ownerPeer)
    expect(deltaRes.ok).toBe(true)
    const delta = await decodeTraceViewOrDelta(deltaRes.ok ? deltaRes.value : {})
    expect(isTraceViewAppend(delta)).toBe(true)
    if (!isTraceViewAppend(delta)) {
      return
    }
    expect(delta.traceId).toBe(id2)
    expect(delta.events).toHaveLength(1)
    expect(delta.events[0]!.payload).toEqual({ text: 'turn two' })

    // Rewriting an earlier event forces fallback to a full TraceViewResult.
    await writeFile(file, dshSession('s-delta', ['rewritten turn one', 'turn two'], root))
    await bumpMtime(file, 10_000)

    const open3 = await channel.handler('session/open', { sessionId: 's' }, signal, ownerPeer)
    expect(open3.ok).toBe(true)
    const { traceId: id3 } = z.parse(openSchema, open3.ok ? open3.value : {})

    const resetRes = await channel.handler('trace/view', { traceId: id3, sinceTraceId: id2 }, signal, ownerPeer)
    expect(resetRes.ok).toBe(true)
    const full = await decodeTraceViewOrDelta(resetRes.ok ? resetRes.value : {})
    expect(isTraceViewResult(full)).toBe(true)
    if (isTraceViewResult(full)) {
      expect(full.trace.events).toHaveLength(2)
      expect(full.trace.events[0]!.payload).toEqual({ text: 'rewritten turn one' })
    }
  })

  it('rotates session/open traceId when a remembered subagent log changes while the main log is untouched', async () => {
    const root = await temps.make('dsh-subagent-stamp-')
    const subDir = join(root, 'sub')
    await mkdir(subDir, { recursive: true })
    const mainFile = join(root, 'session.v4.jsonl')
    const subFile = join(subDir, 'session.v4.jsonl')
    await writeFile(mainFile, dshSession('parent', ['hello'], root))
    await writeFile(subFile, dshSession('child', ['sub one'], root))

    const core = createEstelaCore({ redacts: true })
    const registry = createSessionRegistry({
      persistence: { stat: async () => ({ location: { kind: 'jsonl', path: mainFile } }) },
      fs: core.platform.fs,
      store: core.store,
      redact: core.redact,
    })

    const first = await registry.open('sess-p')
    expect(first.ok).toBe(true)
    if (!first.ok) {
      return
    }
    const issued = registry.resolve(first.traceId)
    expect(issued).toBeDefined()
    registry.rememberSourceFiles({ ...issued!, expect: issued!.expect!, sessionId: 'sess-p' }, [mainFile, subFile])

    // Subagent file grows while mainFile stays completely untouched.
    const withSub = await registry.open('sess-p')
    expect(withSub.ok).toBe(true)
    if (!withSub.ok) {
      return
    }
    await writeFile(subFile, dshSession('child', ['sub one', 'sub two'], root))
    await bumpMtime(subFile, 5000)

    const afterSubWrite = await registry.open('sess-p')
    expect(afterSubWrite.ok).toBe(true)
    if (!afterSubWrite.ok) {
      return
    }
    expect(afterSubWrite.traceId).not.toBe(withSub.traceId)
  })
})
