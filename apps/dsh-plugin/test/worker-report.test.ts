import { createHash } from 'node:crypto'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { REPORT_DATA_PLACEHOLDER, REPORT_ELEMENT_ID } from '@rivus/estela-core'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import * as z from 'zod/mini'
import { reportExportPayloadSchema } from '../src/contract/channel.ts'
import { mountHost } from '../src/host/mount.ts'
import {
  builtHostUrl,
  bumpMtime,
  createFakeHostContext,
  createTempDirs,
  dshSession,
  firstUserText,
  hostEntryUrl,
  openSchema,
  withEnv,
  zstdFixture,
} from './worker-harness.ts'

const temps = createTempDirs()

afterEach(async () => {
  await temps.cleanup()
})

describe('dsh plugin worker trace/report', () => {
  it('builds a redacted report off-thread with the built dist/host.mjs and dist/report-shell.html even when ESTELA_REDACT=0', async () => {
    const root = await temps.make('dsh-worker-report-')
    const home = join(root, 'secret-home-dir')
    await mkdir(home, { recursive: true })
    const file = join(home, 'session.v4.jsonl')
    await writeFile(file, dshSession('w-report', [`secret ${home}/notes.txt token sk-abcdefghijklmnop`], home))

    await withEnv({ ESTELA_REDACT: '0' }, async () => {
      const harness = createFakeHostContext({
        stat: async () => ({ location: { kind: 'jsonl', path: file } }),
      })
      mountHost(harness.ctx, { workerEntry: builtHostUrl, workerHome: home })
      try {
        const opened = await harness.call('session/open', { sessionId: 'w' })
        expect(opened.ok).toBe(true)
        if (!opened.ok) {
          return
        }
        const { traceId } = z.parse(openSchema, opened.value)

        // Live view stays unredacted under ESTELA_REDACT=0.
        const view = await harness.call('trace/view', { traceId })
        expect(view.ok).toBe(true)
        if (view.ok) {
          expect(await firstUserText(view.value)).toContain(home)
        }

        // Report built inside the worker MUST always redact and match the pre-baked CSP hash.
        const reportRes = await harness.call('trace/report', { traceId, locale: 'en' })
        expect(reportRes.ok).toBe(true)
        if (!reportRes.ok) {
          return
        }
        const payload = z.parse(reportExportPayloadSchema, reportRes.value)
        expect(payload.filename).toBe('estela-report-w-report.html')
        expect(payload.truncated).toBe(false)
        expect(payload.events).toBeGreaterThan(0)
        expect(payload.events).toBe(payload.total)
        expect(payload.html).not.toContain(REPORT_DATA_PLACEHOLDER)
        expect(payload.html).not.toContain(home)
        expect(payload.html).not.toContain('sk-abcdefghijklmnop')
        expect(payload.html).toContain('~/notes.txt')
        expect(payload.html).toContain(`<script type="application/json" id="${REPORT_ELEMENT_ID}">`)

        const scriptMatch = /<script type="module">([\s\S]+)<\/script>/.exec(payload.html)
        expect(scriptMatch).not.toBeNull()
        const hash = createHash('sha256').update(scriptMatch![1]!, 'utf8').digest('base64')
        expect(payload.html).toContain(`script-src 'sha256-${hash}'`)
      } finally {
        await harness.dispose()
      }
    })
  })

  it('builds a report for compressed zstd logs and rejects mutated evicted sessions with estela/stale in the worker', async () => {
    const root = await temps.make('dsh-worker-report-zstd-')
    const zstdFile = join(root, 'zstd/session.v4.jsonl.zstd')
    await mkdir(dirname(zstdFile), { recursive: true })
    await cp(zstdFixture, zstdFile)

    const files: string[] = []
    for (let index = 0; index < 4; index += 1) {
      const dir = join(root, `p-${index}`)
      await mkdir(dir, { recursive: true })
      const file = join(dir, 'session.v4.jsonl')
      await writeFile(file, dshSession(`p-${index}`, [`msg ${index}`], root))
      files.push(file)
    }

    const harness = createFakeHostContext({
      stat: async id => {
        if (id === 'zstd') {
          return { location: { kind: 'jsonl', path: zstdFile } }
        }
        const file = files[Number(id)]
        return file ? { location: { kind: 'jsonl', path: file } } : undefined
      },
    })
    mountHost(harness.ctx, { workerEntry: hostEntryUrl, workerHome: root })
    try {
      const openZ = await harness.call('session/open', { sessionId: 'zstd' })
      expect(openZ.ok).toBe(true)
      if (!openZ.ok) {
        return
      }
      const zTraceId = z.parse(openSchema, openZ.value).traceId
      const zReport = await harness.call('trace/report', { traceId: zTraceId, locale: 'zh-CN' })
      expect(zReport.ok).toBe(true)
      if (zReport.ok) {
        const parsed = z.parse(reportExportPayloadSchema, zReport.value)
        expect(parsed.events).toBeGreaterThan(0)
        expect(parsed.html).toContain('"locale":"zh-CN"')
      }

      // Evict session 0 then overwrite it with garbage and bump mtime -> estela/stale without reading.
      let id0 = ''
      for (let index = 0; index < 4; index += 1) {
        const opened = await harness.call('session/open', { sessionId: String(index) })
        expect(opened.ok).toBe(true)
        if (!opened.ok) {
          return
        }
        const { traceId } = z.parse(openSchema, opened.value)
        await harness.call('trace/view', { traceId })
        if (index === 0) {
          id0 = traceId
        }
      }
      await writeFile(files[0]!, 'not valid jsonl\n')
      await bumpMtime(files[0]!, 5000)
      const stale = await harness.call('trace/report', { traceId: id0 })
      expect(stale.ok).toBe(false)
      if (!stale.ok) {
        expect(stale.error.code).toBe('estela/stale')
      }
    } finally {
      await harness.dispose()
    }
  })
})
