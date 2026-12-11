import { snapshotPricing } from '@rivus/estela-kernel'
import type { SessionAdapter } from '@rivus/agent-kit/sessions'
import type { Transcript } from '@rivus/agent-kit/transcript'
import { ok } from '@rivus/agent-kit/catalog'
import { createNodePlatform } from '@rivus/agent-kit/node'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { CURRENT_TRACE_ID } from '@rivus/estela-core'
import { openSessionIndex } from '@rivus/estela-runtime-node'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { SessionCatalog } from '../src/catalog/session-catalog.ts'
import { loadSession } from '../src/sessions/load-session.ts'
import { oneLine, toKitPath } from '../src/sessions/session-target.ts'
import { createTraceStore } from '../src/store/trace-store.ts'

const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..')

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function tempHome(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'catalog-cache-'))
  dirs.push(dir)
  return dir
}

const source = { file: 'fixture', offset: 0, length: 1, line: 1 }

/** One session per `*.jsonl` file under `<home>/sessions`; the file text is the title and the prompt. */
function fakeAdapter(home: string, loads: string[]): SessionAdapter {
  const root = join(home, 'sessions')
  return {
    specificationVersion: 'sessions-v1',
    agent: 'fake',
    displayName: 'Fake',
    // The fake ignores `home`; the rule only satisfies `sessionAdapterHome`.
    home: { defaultPath: [] },
    capabilities: ['requests'],
    roots: () => [root],
    async *discover(_platform, dir, opts) {
      const names = (await readdir(dir)).filter(name => name.endsWith('.jsonl')).toSorted()
      opts?.onTotal?.(names.length)
      for (const name of names) {
        const path = join(dir, name)
        if (name.startsWith('bad')) {
          yield {
            ref: { agent: 'fake', path },
            error: { _tag: 'ReadFailed', path, message: `fake: ${path}:4: unknown format generation` },
          }
          continue
        }
        const title = await readFile(path, 'utf8')
        yield {
          ref: { agent: 'fake', path },
          title,
          firstPrompt: title,
          lastActiveAt: (await stat(path)).mtimeMs,
          sizeBytes: 1,
        }
      }
    },
    async detect() {
      return false
    },
    async load(_platform, ref) {
      loads.push(ref.path)
      const transcript: Transcript = {
        agent: 'fake',
        session: { id: ref.path },
        capabilities: ['requests'],
        agents: [{ id: 'main' }],
        events: [
          { id: 'u', seq: 0, ts: 1, kind: 'user', payload: { text: 'hello' }, source },
          { id: 'r', seq: 1, ts: 2, kind: 'request', payload: {}, source },
        ],
        skipped: [],
      }
      return ok(transcript)
    },
  }
}

async function session(home: string, name: string, text: string): Promise<string> {
  await mkdir(join(home, 'sessions'), { recursive: true })
  const path = join(home, 'sessions', name)
  await writeFile(path, text)
  return path
}

describe('session catalog cache', () => {
  it('sends an empty delta after discover on an unchanged home, and re-reads a changed file', async () => {
    const home = await tempHome()
    await session(home, 'a.jsonl', 'Alpha')
    const changed = await session(home, 'b.jsonl', 'Beta')
    // A fractional mtime, as APFS and ext4 report.
    await utimes(changed, 1_758_000_000.123_456, 1_758_000_000.123_456)
    const file = join(home, 'index.sqlite')
    const platform = createNodePlatform({ home, env: {} })
    const loads: string[] = []
    const first = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, loads) },
      index: openSessionIndex({ summaryVersion: 1, file }),
    })
    await first.whenIdle()
    first.close()
    expect(loads).toHaveLength(2)

    const second = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, loads) },
      index: openSessionIndex({ summaryVersion: 1, file }),
    })
    const cached = await second.listSessions()
    await second.discovered()
    const delta = await second.listSessions({ since: cached.revision })
    expect(delta.rows).toEqual([])
    expect(delta.removed).toBeUndefined()
    second.close()

    await writeFile(changed, 'Beta, edited')
    const third = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, loads) },
      index: openSessionIndex({ summaryVersion: 1, file }),
      deferSummaries: true,
    })
    const before = await third.listSessions()
    await third.discovered()
    const after = await third.listSessions({ since: before.revision })
    expect(after.rows.map(row => [row.title, row.pending])).toEqual([['Beta, edited', true]])
    third.close()
  })

  it('does not serve a summary cached by the former host-* readers, and recomputes it', async () => {
    const home = await tempHome()
    await session(home, 'a.jsonl', 'Alpha')
    // A cache from the former `host-*` readers: the production cache path, written at summary version 1.
    const cache = join(home, 'cache')
    const eraFile = join(cache, 'rivus-estela/index.sqlite')
    await mkdir(dirname(eraFile), { recursive: true })
    const platform = createNodePlatform({ home, env: {} })
    const era = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, []) },
      index: openSessionIndex({ file: eraFile, summaryVersion: 1 }),
    })
    await era.whenIdle()
    era.close()
    expect((await stat(eraFile)).size).toBeGreaterThan(0)

    // The production default (the catalog opens its own index) refuses version 1.
    const current = new SessionCatalog({
      platform: createNodePlatform({ home, env: { XDG_CACHE_HOME: cache } }),
      adapters: { fake: fakeAdapter(home, []) },
    })
    const listed = await current.listSessions()
    expect(current.startedFromIndex).toBe(true)
    expect(listed.rows[0]?.pending).toBe(true)
    expect(listed.rows[0]?.requests).toBeUndefined()
    await current.whenIdle()
    const done = await current.listSessions()
    expect(done.rows[0]?.pending).toBe(false)
    expect(done.rows[0]?.requests).toBe(1)
    current.close()
  })

  it('re-summarizes a row cached under an older SUMMARY_VERSION', async () => {
    const home = await tempHome()
    const path = await session(home, 'a.jsonl', 'Alpha')
    const file = join(home, 'index.sqlite')
    const platform = createNodePlatform({ home, env: {} })
    const loads: string[] = []
    const old = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, loads) },
      index: openSessionIndex({ file, summaryVersion: 0 }),
    })
    await old.whenIdle()
    old.close()
    const current = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, loads) },
      index: openSessionIndex({ summaryVersion: 1, file }),
    })
    const listed = await current.listSessions()
    expect(listed.rows[0]?.pending).toBe(true)
    await current.whenIdle()
    expect((await current.listSessions()).rows[0]?.requests).toBe(1)
    // `summarizeRow` hands the kit the discovered path as it is; on Windows the kit hands its adapter the `/` form.
    expect(loads).toEqual([toKitPath(path), toKitPath(path)])
    current.close()
  })

  it('re-summarizes a row priced at another price snapshot, then serves it from the cache', async () => {
    const home = await tempHome()
    await session(home, 'a.jsonl', 'Alpha')
    const file = join(home, 'index.sqlite')
    const platform = createNodePlatform({ home, env: {} })
    const loads: string[] = []
    const start = () =>
      new SessionCatalog({
        platform,
        adapters: { fake: fakeAdapter(home, loads) },
        index: openSessionIndex({ summaryVersion: 1, file }),
      })
    const first = start()
    await first.whenIdle()
    first.close()
    expect(loads).toHaveLength(1)
    // As a previous Estela left it: the same summary, priced at an older snapshot.
    const index = openSessionIndex({ summaryVersion: 1, file })
    index.putSummaries(
      index.rows().map(row => ({ ...row, summary: { ...row.summary, cost: { prices: 'older-prices' } }, prompts: [] })),
    )
    index.close()

    const second = start()
    expect((await second.listSessions()).rows[0]?.pending).toBe(true)
    await second.whenIdle()
    const listed = await second.listSessions()
    expect(loads).toHaveLength(2)
    expect(listed.pricesVersion).toBe(snapshotPricing().version)
    // The fake's one request records no usage: unpriced, and no sum, never $0.
    expect(listed.rows[0]).toMatchObject({ requests: 1, unpricedRequests: 1 })
    expect(listed.rows[0]).not.toHaveProperty('costUsd')
    second.close()

    const third = start()
    expect((await third.listSessions()).rows[0]?.pending).toBe(false)
    await third.whenIdle()
    expect(loads).toHaveLength(2)
    third.close()
  })

  it('re-summarizes a row cached under the previous index content revision', async () => {
    const home = await tempHome()
    const path = await session(home, 'a.jsonl', 'Alpha')
    const file = join(home, 'index.sqlite')
    const platform = createNodePlatform({ home, env: {} })
    const loads: string[] = []
    // Summary version 2 identifies rows written before the index content revision.
    // Keep the fixture version pinned so those rows must be recomputed.
    const old = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, loads) },
      index: openSessionIndex({ file, summaryVersion: 2 }),
    })
    await old.whenIdle()
    old.close()

    const current = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, loads) },
      index: openSessionIndex({ summaryVersion: 3, file }),
    })
    const listed = await current.listSessions()
    expect(listed.rows[0]?.pending).toBe(true)
    await current.whenIdle()
    const done = await current.listSessions()
    expect(done.rows[0]?.requests).toBe(1)
    // `summarizeRow` hands the kit the discovered path as it is; on Windows the kit hands its adapter the `/` form.
    expect(loads).toEqual([toKitPath(path), toKitPath(path)])
    // The recomputed prompts are searchable through the index.
    const found = await current.listSessions({ query: 'hello' })
    expect(found.matches).toEqual([done.rows[0]?.traceId])
    current.close()
  })

  it('places an unreadable file at its mtime, not at 1970', async () => {
    const home = await tempHome()
    const bad = await session(home, 'bad.jsonl', 'x')
    const catalog = new SessionCatalog({
      platform: createNodePlatform({ home, env: {} }),
      adapters: { fake: fakeAdapter(home, []) },
      noIndex: true,
    })
    const row = (await catalog.listSessions()).rows[0]!
    expect(row.error?.line).toBe(4)
    // The platform recomputes `mtimeMs` from the stat's nanoseconds, so the two reads round
    // the same instant differently at the last fraction; compare within a microsecond.
    expect(row.lastActiveAt).toBeCloseTo((await stat(bad)).mtimeMs, 3)
  })

  // A file where the cache directory should be fails the index on every system; chmod cannot make
  // a directory read-only on Windows.
  it('runs without the index when the cache directory cannot be created', async () => {
    const home = await tempHome()
    await session(home, 'a.jsonl', 'Alpha')
    const cache = join(home, 'cache')
    await writeFile(cache, '')
    const catalog = new SessionCatalog({
      platform: createNodePlatform({ home, env: { XDG_CACHE_HOME: cache } }),
      adapters: { fake: fakeAdapter(home, []) },
    })
    expect(catalog.indexUnavailable).toMatch(/ENOTDIR|EEXIST|ENOENT|not a directory/i)
    expect(catalog.indexUnavailable).not.toContain(home)
    expect(catalog.indexUnavailable).toContain(join('~', 'cache'))
    await catalog.whenIdle()
    const listed = await catalog.listSessions({ query: 'Alp' })
    expect(listed.rows[0]?.requests).toBe(1)
    expect(listed.matches).toHaveLength(1)
  })

  it('gives a file opened by path the same trace id as its list row', async () => {
    const home = await tempHome()
    const dir = join(home, '.claude/projects/app')
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'session.jsonl')
    await writeFile(path, await readFile(join(repo, 'fixtures/sessions/claude-code/conformance/plain/session.jsonl')))
    const platform = createNodePlatform({ home, env: {} })
    const catalog = new SessionCatalog({ platform, noIndex: true, deferSummaries: true })
    const trace = await loadSession({ path }, { platform })
    const opened = catalog.openPath({ path }, trace)
    const listed = await catalog.listSessions()
    expect(listed.rows.map(row => row.traceId)).toEqual([opened])

    // The TraceStore resolves list trace ids through the catalog; `current` shares the row's entry.
    const traces = createTraceStore({ platform, redacts: true, resolve: traceId => catalog.resolve(traceId) })
    await traces.seed({ key: opened, target: { path } }, trace)
    const byTraceId = await traces.store.view(opened)
    const byCurrent = await traces.store.view(CURRENT_TRACE_ID)
    expect(byTraceId.trace.events.length).toBe(trace.events.length)
    expect(byCurrent.trace).toBe(byTraceId.trace)
    expect(traces.store.cachedKeys()).toEqual([opened])
    const first = trace.events[0]!
    expect((await traces.store.event(opened, first.id)).original).toEqual(first.original)
    await expect(traces.store.view('0'.repeat(24))).rejects.toThrow(/unknown trace id/)
  })

  it('resolves every list row for the TraceStore, loading it on first use', async () => {
    const home = await tempHome()
    const dir = join(home, '.claude/projects/app')
    await mkdir(dir, { recursive: true })
    const path = join(dir, 'session.jsonl')
    await writeFile(path, await readFile(join(repo, 'fixtures/sessions/claude-code/conformance/plain/session.jsonl')))
    const platform = createNodePlatform({ home, env: {} })
    const catalog = new SessionCatalog({ platform, noIndex: true, deferSummaries: true })
    const [row] = (await catalog.listSessions()).rows
    const traces = createTraceStore({ platform, redacts: true, resolve: traceId => catalog.resolve(traceId) })
    const handle = await traces.store.open(row!.traceId, {})
    await handle.done
    expect(handle.progress().bytesRead).toBe(handle.progress().totalBytes)
    const view = await traces.store.view(row!.traceId)
    expect(view.trace.events.length).toBeGreaterThan(0)
    expect(view.trace.events.every(event => !('original' in event))).toBe(true)
    await expect(traces.store.view(CURRENT_TRACE_ID)).rejects.toThrow(/unknown trace id/)
  })

  it('searches in memory with the index rule when there is no index', async () => {
    const home = await tempHome()
    await session(home, 'a.jsonl', 'Über die Tests')
    await session(home, 'b.jsonl', 'Plain session')
    const catalog = new SessionCatalog({
      platform: createNodePlatform({ home, env: {} }),
      adapters: { fake: fakeAdapter(home, []) },
      noIndex: true,
      deferSummaries: true,
    })
    const titles = async (query: string) => {
      const listed = await catalog.listSessions({ query })
      return listed.matches?.map(traceId => listed.rows.find(row => row.traceId === traceId)?.title)
    }
    expect(await titles('ai')).toEqual(['Plain session'])
    expect(await titles('üb')).toEqual(['Über die Tests'])
    expect(await titles('ÜBER')).toEqual(['Über die Tests'])
    expect(await titles('nope')).toEqual([])
  })

  it('answers list-sessions at once while another process holds BEGIN EXCLUSIVE on the index', async () => {
    const home = await tempHome()
    await session(home, 'a.jsonl', 'Alpha')
    const file = join(home, 'index.sqlite')
    const platform = createNodePlatform({ home, env: {} })
    const first = new SessionCatalog({
      platform,
      adapters: { fake: fakeAdapter(home, []) },
      index: openSessionIndex({ summaryVersion: 1, file }),
    })
    await first.whenIdle()
    first.close()
    await session(home, 'b.jsonl', 'Beta')
    const holder = spawn(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        '-e',
        `
      const { DatabaseSync } = require('node:sqlite')
      const db = new DatabaseSync(${JSON.stringify(file)})
      db.exec('BEGIN EXCLUSIVE')
      db.exec("UPDATE sessions SET title = 'held'")
      process.stdout.write('locked\\n')
      setTimeout(() => { db.exec('ROLLBACK'); db.close() }, 5000)
    `,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    const holderExited = new Promise<void>(resolve => holder.once('exit', () => resolve()))
    await new Promise<void>(resolve => holder.stdout.once('data', () => resolve()))
    try {
      const started = performance.now()
      const second = new SessionCatalog({
        platform,
        adapters: { fake: fakeAdapter(home, []) },
        index: openSessionIndex({ summaryVersion: 1, file }),
      })
      const listed = await second.listSessions({ query: 'Alp' })
      expect(listed.rows.map(row => row.title)).toEqual(['Alpha'])
      expect(listed.matches).toHaveLength(1)
      await second.whenIdle()
      const after = await second.listSessions()
      expect(after.rows.map(row => [row.title, row.pending])).toEqual([
        ['Beta', false],
        ['Alpha', false],
      ])
      expect(performance.now() - started).toBeLessThan(2_000)
      second.close()
    } finally {
      holder.kill()
      // Windows keeps the holder's index files locked until it has exited, and the temp home goes after the test.
      await holderExited
    }
  })

  it('recovers a legacy Infinity TPS row to NULL and hits the SQLite cache on subsequent restarts', async () => {
    const home = await tempHome()
    const chats = join(home, '.qwen/projects/demo/chats')
    await mkdir(chats, { recursive: true })
    const raw = await readFile(
      join(repo, 'fixtures/sessions/qwen-code/conformance/projects/demo/chats/sess-1.jsonl'),
      'utf8',
    )
    await writeFile(join(chats, 'sess-1.jsonl'), raw.replaceAll('"duration_ms": 350', '"duration_ms": 1e-308'))
    const platform = createNodePlatform({ home, env: {} })
    const openIndex = () => openSessionIndex({ summaryVersion: 1, file: join(home, 'index.sqlite') })
    const open = (deferSummaries = false) => new SessionCatalog({ platform, index: openIndex(), deferSummaries })

    const first = open()
    await first.whenIdle()
    const [initial] = (await first.listSessions()).rows
    expect(initial?.pending).toBe(false)
    expect(initial).not.toHaveProperty('tokensPerSecond')
    first.close()

    // As a pre-fix Estela left it: the same cached row with a non-finite Infinity rate stored in SQLite.
    const index = openIndex()
    const seeded = index.rows()
    expect(seeded[0]?.summary).toBeDefined()
    expect(seeded[0]?.summary).not.toHaveProperty('tokensPerSecond')
    const overflow = { tokensPerSecond: Number.POSITIVE_INFINITY }
    index.putSummaries(seeded.map(row => ({ ...row, summary: { ...row.summary, ...overflow }, prompts: [] })))
    expect(index.rows()[0]?.summary).toBeUndefined()
    index.close()

    const recovered = open(true)
    const [stale] = (await recovered.listSessions()).rows
    expect(recovered.startedFromIndex).toBe(true)
    expect(stale?.pending).toBe(true)
    expect(stale).not.toHaveProperty('tokensPerSecond')
    await recovered.discovered()
    expect((await recovered.listSessions()).rows[0]?.pending).toBe(true)
    recovered.resumeSummaries()
    await recovered.whenIdle()
    const [repaired] = (await recovered.listSessions()).rows
    expect(repaired?.pending).toBe(false)
    expect(repaired).not.toHaveProperty('tokensPerSecond')
    recovered.close()

    const check = openIndex()
    expect(check.rows()[0]?.summary).toBeDefined()
    expect(check.rows()[0]?.summary).not.toHaveProperty('tokensPerSecond')
    check.close()

    const third = open(true)
    const cached = await third.listSessions()
    expect(cached.rows).toHaveLength(1)
    expect(cached.rows[0]?.pending).toBe(false)
    expect(cached.rows[0]).not.toHaveProperty('tokensPerSecond')
    await third.discovered()
    expect((await third.listSessions({ since: cached.revision })).rows).toEqual([])
    third.close()
  })

  it('keeps picker labels on one line without format characters', () => {
    expect(oneLine('Fix\u202E txt.exe\u200B the\nbug\t now')).toBe('Fix txt.exe the bug now')
  })
})
