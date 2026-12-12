import { openSessionIndex, type SessionIndex } from '@rivus/estela-runtime-node'
import type { ListSessionsResult } from '@rivus/estela-rpc'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createNodePlatform } from '@rivus/agent-kit/node'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { SessionCatalog } from '../src/catalog/session-catalog.ts'
import { listSessionPage } from '../src/agent-tools/session-list.ts'
import { serverRedaction } from '../src/sessions/redaction.ts'
import { createTraceStore } from '../src/store/trace-store.ts'

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/sessions/claude-code/conformance')
const homes: string[] = []
const catalogs = new Set<SessionCatalog>()

afterEach(async () => {
  for (const catalog of catalogs) {
    catalog.close()
  }
  catalogs.clear()
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'content-search-'))
  homes.push(home)
  const dir = join(home, '.claude/projects/plain')
  await cp(join(fixtures, 'plain'), dir, { recursive: true })
  const path = join(dir, 'session.jsonl')
  const platform = createNodePlatform({ home, env: {} })
  const open = async (
    options: { contentIndex?: boolean; noIndex?: boolean; redacts?: boolean; index?: SessionIndex } = {},
  ) => {
    const catalog = new SessionCatalog({ platform, ...options })
    catalogs.add(catalog)
    await catalog.whenIdle()
    return catalog
  }
  return { home, path, open, platform }
}

async function search(catalog: SessionCatalog, query: string, since?: number): Promise<ListSessionsResult> {
  let result = await catalog.listSessions({ query, since })
  for (let i = 0; result.content?.pending && i < 20; i++) {
    result = await catalog.listSessions({ query, since })
  }
  expect(result.content?.pending).not.toBe(true)
  return result
}

describe('browser content search', () => {
  it('adds event hits to the current query even on an empty row delta, without expanding MCP search', async () => {
    const { open, home } = await fixture()
    const catalog = await open()
    const listed = await catalog.listSessions()
    const traceId = listed.rows[0]!.traceId
    expect(listed).not.toHaveProperty('content')
    for (const [query, kind] of [
      ['SUITE FAILED', 'assistant'],
      ['test command', 'reasoning'],
      ['1 failed', 'tool_result'],
    ] as const) {
      const found = await search(catalog, query, listed.revision)
      expect(found.matches).toEqual([traceId])
      expect(found.rows).toEqual([])
      expect(found.content?.hits).toMatchObject([{ traceId, kind }])
      expect(found.content?.hits[0]?.match.toLowerCase()).toBe(query.toLowerCase())
      expect((await listSessionPage(catalog, { query }, serverRedaction(home))).total).toBe(0)
    }
    expect((await search(catalog, 'npm test')).matches).toEqual([])
    expect((await search(catalog, 'file-history-snapshot')).matches).toEqual([])
    const both = await search(catalog, 'test')
    expect(both.matches).toEqual([traceId])
    expect(both.content?.hits).toMatchObject([{ kind: 'reasoning' }])
    const prompt = await search(catalog, 'Run the tests')
    expect(prompt.matches).toEqual([traceId])
    expect(prompt.content?.hits).toEqual([])
  })

  it('redacts whole values before storing or clipping and resolves a hostile event id from the loaded view', async () => {
    const { open, home, path, platform } = await fixture()
    const secret = 'sk-' + 'a'.repeat(40)
    const before = await readFile(path, 'utf8')
    // Place a second credential across the event's byte limit. Clipping first would expose its prefix.
    const prefix = `${'a'.repeat(5000)} ${secret} ${home}/result 诊断标记`
    const shownBytes = Buffer.byteLength(serverRedaction(home).text(prefix))
    const text = `${prefix}${'x'.repeat(8192 - shownBytes - 12)} ${secret}`
    await writeFile(
      path,
      before.replace('"The suite failed."', () => JSON.stringify(text)).replace('"uuid":"a2"', '"uuid":"@e0"'),
    )
    const index = openSessionIndex({ file: join(home, 'inspection.sqlite'), summaryVersion: 1 })
    const catalog = await open({ redacts: false, index })
    expect((await listSessionPage(catalog, { query: '诊断' }, serverRedaction(home))).total).toBe(0)
    expect(index.content!.has(index.rows()[0]!)).toBe(false)
    expect([...index.content!.search('诊断')]).toEqual([])
    const found = await search(catalog, '诊断')
    const hit = found.content?.hits[0]
    expect(hit).toMatchObject({ kind: 'assistant', match: '诊断' })
    expect(hit?.before).toContain('[redacted] ~/result')
    expect(JSON.stringify(hit)).not.toContain(home)
    expect([...index.content!.search(secret)]).toEqual([])
    const stored = [...index.content!.search('诊断')][0]!
    expect(stored.text).toContain('[redacted] ~/result 诊断标记')
    expect(stored.text).not.toContain(home)
    expect(stored.text.endsWith(' [redacted]')).toBe(true)
    expect(stored.text).not.toContain('sk-')
    expect((await search(catalog, secret)).matches).toEqual([])
    const { store } = createTraceStore({ platform, redacts: true, resolve: traceId => catalog.resolve(traceId) })
    const view = await store.view(hit!.traceId)
    const event = view.trace.events[hit!.position]!
    expect(event.id).toBe(`@e${hit!.position}`)
    expect((await store.event(hit!.traceId, event.id)).payload.text).toContain('诊断标记')
  })

  it('keeps the opt-out effective on cold and populated caches and reindexes updated content', async () => {
    const { open, path, home } = await fixture()
    const index = openSessionIndex({ file: join(home, 'cold.sqlite'), summaryVersion: 1 })
    const cold = await open({ contentIndex: false, index })
    expect((await search(cold, 'suite failed')).matches).toEqual([])
    expect([...index.content!.search('suite failed')]).toEqual([])
    expect(index.content!.has(index.rows()[0]!)).toBe(false)
    const enabled = await open()
    expect((await search(enabled, 'suite failed')).matches).toHaveLength(1)
    for (const catalog of [await open({ contentIndex: false }), await open({ noIndex: true })]) {
      const excluded = await search(catalog, 'suite failed')
      expect(excluded.matches).toEqual([])
      expect(excluded).not.toHaveProperty('content')
      expect((await search(catalog, 'run the tests')).matches).toHaveLength(1)
    }
    const text = await readFile(path, 'utf8')
    await writeFile(path, text.replace('The suite failed.', 'Updated suite succeeded.'))
    const changed = await open()
    expect((await search(changed, 'suite failed')).matches).toEqual([])
    expect((await search(changed, 'suite succeeded')).matches).toHaveLength(1)
  })
})
