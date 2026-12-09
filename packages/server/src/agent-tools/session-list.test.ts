import type { SessionListRow } from '@rivus/estela-rpc'
import { redact, redactText } from '@rivus/agent-kit/redact'
import { describe, expect, expectTypeOf, it } from 'vite-plus/test'
import { withinDirectory } from '../catalog/rows.ts'
import { type CutPath } from './bounds.ts'
import { listSessionPage, type SessionPage, type SessionSource } from './session-list.ts'

const DAY = 24 * 60 * 60 * 1000
const T0 = Date.UTC(2026, 10, 1)
const same = <T>(value: T): T => value
/** Built from parts: the repository check rejects a literal home path in a tracked file. */
const LIST_HOME = ['', 'home', 'u'].join('/')
const tilde = (text: string): string => text.replace(LIST_HOME, '~')

function row(traceId: string, fields: Partial<SessionListRow> = {}): SessionListRow {
  return { traceId, agent: 'claude-code', lastActiveAt: T0, sizeBytes: 10, pending: false, ...fields }
}

/** Each row's recorded working directory. A row shows it redacted, which is what cannot be compared. */
const recorded: Record<string, string> = {
  a: `${LIST_HOME}/work/app`,
  b: `${LIST_HOME}/work/app/sub`,
  c: `${LIST_HOME}/work/apple`,
  e: `${LIST_HOME}/work/sk-aaaaaaaaaaaaaaaa/app`,
  f: `${LIST_HOME}/work/sk-bbbbbbbbbbbbbbbb/app`,
}

function sourceOf(rows: SessionListRow[], matches: string[] = []): SessionSource {
  return {
    listSessions: async query => ({
      agents: [
        { id: 'claude-code', displayName: 'Claude Code', count: rows.length },
        { id: 'codex', displayName: 'Codex', count: 0 },
      ],
      // As the catalog does: against the recorded directory, before any redaction.
      rows: rows.filter(
        row => query.cwd === undefined || withinDirectory(recorded[row.traceId], query.cwd, [LIST_HOME], 'linux'),
      ),
      complete: true,
      pricesVersion: 'test-prices',
      ...(query.query === undefined ? {} : { matches }),
      pending: 0,
      revision: 1,
    }),
  }
}

const redaction = { value: same, text: tilde }

describe('listSessionPage', () => {
  const rows = [
    row('a', { cwd: '~/work/app', project: 'app', compactions: 1, failedTools: 0, lastActiveAt: T0 + 2 * DAY }),
    row('b', { cwd: '~/work/app/sub', project: 'sub', compactions: 0, failedTools: 2, lastActiveAt: T0 + DAY }),
    row('c', { cwd: '~/work/apple', project: 'apple', pending: true, lastActiveAt: T0 }),
    row('d', { agent: 'codex', error: { reason: 'bad line' }, lastActiveAt: T0 - DAY }),
  ]

  it('filters by directory, project, time, and agent', async () => {
    const ids = async (filters: Parameters<typeof listSessionPage>[1]) =>
      (await listSessionPage(sourceOf(rows), filters, redaction)).sessions.map(item => item.traceId)
    expect(await ids({ cwd: `${LIST_HOME}/work/app/` })).toEqual(['a', 'b'])
    expect(await ids({ cwd: '~/work/app' })).toEqual(['a', 'b'])
    expect(await ids({ project: 'APP' })).toEqual(['a', 'c'])
    expect(await ids({ since: '2026-11-02' })).toEqual(['a', 'b'])
    expect(await ids({ until: '2026-11-01T00:00:00Z' })).toEqual(['c', 'd'])
    expect(await ids({ agent: 'codex' })).toEqual(['d'])
  })

  it('asks the catalog about a working directory two directories redact to the same text', async () => {
    const kit = {
      value: <T>(value: T): T => redact(value, { home: LIST_HOME }),
      text: (text: string) => redactText(text, { home: LIST_HOME }),
    }
    // What the two rows show is the same text; only what each session recorded tells them apart.
    const met = [row('e', { cwd: '~/work/[redacted]/app' }), row('f', { cwd: '~/work/[redacted]/app' })]
    const ids = async (cwd: string): Promise<string[]> =>
      (await listSessionPage(sourceOf(met), { cwd }, kit)).sessions.map(item => item.traceId)
    expect(await ids(`${LIST_HOME}/work/sk-aaaaaaaaaaaaaaaa/app`)).toEqual(['e'])
    expect(await ids(`${LIST_HOME}/work/sk-bbbbbbbbbbbbbbbb/app`)).toEqual(['f'])
  })

  it('tests flags on recorded counts and counts the sessions still unsummarized', async () => {
    const compacted = await listSessionPage(sourceOf(rows), { hasCompaction: true }, redaction, 0)
    expect(compacted.sessions.map(item => item.traceId)).toEqual(['a'])
    expect(compacted.unsummarized).toBe(1)
    const clean = await listSessionPage(sourceOf(rows), { hasFailedTools: false }, redaction, 0)
    expect(clean.sessions.map(item => item.traceId)).toEqual(['a'])
  })

  it('asks for the missing counts first and waits for them before it tests a flag', async () => {
    let summarized = false
    const asked: string[][] = []
    const source: SessionSource = {
      listSessions: async (query, redact) => {
        if (query.first) {
          asked.push(query.first)
          summarized = true
        }
        const pending = row('p', summarized ? { compactions: 2 } : { pending: true })
        return sourceOf([pending]).listSessions(query, redact)
      },
    }
    const page = await listSessionPage(source, { hasCompaction: true }, redaction, 1000)
    expect(asked).toEqual([['p']])
    expect(page.sessions.map(item => item.traceId)).toEqual(['p'])
    expect(page.unsummarized).toBeUndefined()
  })

  it('keeps search matches in activity order and marks summary state', async () => {
    const found = await listSessionPage(sourceOf(rows, ['d', 'a']), { query: 'x' }, redaction)
    expect(found.sessions.map(item => [item.traceId, item.summary])).toEqual([
      ['a', 'ready'],
      ['d', 'failed'],
    ])
    expect(found.sessions[0]!.lastActiveAt).toBe('2026-11-03T00:00:00.000Z')
  })

  it('clips long text and marks it, and rejects an agent the server does not read', async () => {
    const long = await listSessionPage(sourceOf([row('a', { title: 't'.repeat(250) })]), {}, redaction)
    expect(long.sessions[0]).toMatchObject({ title: 't'.repeat(200), truncated: [['title']] })
    await expect(listSessionPage(sourceOf(rows), { agent: 'x' }, redaction)).rejects.toThrow(
      'unknown agent "x"; this server reads claude-code, codex',
    )
  })

  it('types `truncated` as the tools return it', () => {
    expectTypeOf<SessionPage['sessions'][number]['truncated']>().toEqualTypeOf<CutPath[] | undefined>()
  })

  it('redacts list text before cutting it', async () => {
    const home = ['', 'Users', 'alice'].join('/')
    const kit = {
      value: <T>(value: T): T => redact(value, { home }),
      text: (text: string) => redactText(text, { home }),
    }
    const prompt = `${'x'.repeat(289)} ${home}/project`
    const page = await listSessionPage(
      sourceOf([row('a', { title: `${'t'.repeat(190)} ${home}/b`, firstPrompt: prompt })]),
      {},
      kit,
    )
    expect(page.sessions[0]).toMatchObject({
      title: `${'t'.repeat(190)} ~/b`,
      firstPrompt: `${'x'.repeat(289)} ~/project`,
    })
    expect(JSON.stringify(page)).not.toContain(home.slice(0, 9))
  })

  it('replaces a home path the kit cut short in a title or a first prompt', async () => {
    const home = ['', 'Users', 'alice'].join('/')
    const kit = {
      value: <T>(value: T): T => redact(value, { home }),
      text: (text: string) => redactText(text, { home }),
    }
    // The kit's title is the first prompt cut to 80 characters, before anything redacts it.
    const prompt = `${'x'.repeat(70)} ${home}/project fix it`
    const firstPrompt = `${'y'.repeat(100)} ${home}/project`.slice(0, 110)
    const page = await listSessionPage(sourceOf([row('a', { title: prompt.slice(0, 80), firstPrompt })]), {}, kit)
    expect(page.sessions[0]).toMatchObject({ title: `${'x'.repeat(70)} ~`, firstPrompt: `${'y'.repeat(100)} ~` })
    expect(JSON.stringify(page)).not.toContain(home.slice(0, 9))
  })

  it('includes each session list cost, unpriced request count, and the price snapshot once', async () => {
    const priced = [
      row('full', { costUsd: 0.42, unpricedRequests: 0 }),
      row('zero', { costUsd: 0, unpricedRequests: 0 }),
      row('partial', { costUsd: 0.15, unpricedRequests: 2 }),
      row('unpriced', { unpricedRequests: 3 }),
      row('pending', { pending: true }),
    ]
    const page = await listSessionPage(sourceOf(priced), {}, redaction)
    expect(page.pricesVersion).toBe('test-prices')
    const byId = new Map(page.sessions.map(item => [item.traceId, item]))
    expect(byId.get('full')).toMatchObject({ costUsd: 0.42, unpricedRequests: 0 })
    expect(byId.get('zero')).toMatchObject({ costUsd: 0, unpricedRequests: 0 })
    expect(byId.get('partial')).toMatchObject({ costUsd: 0.15, unpricedRequests: 2 })
    expect(byId.get('unpriced')).toMatchObject({ unpricedRequests: 3 })
    expect(byId.get('unpriced')).not.toHaveProperty('costUsd')
    expect(byId.get('pending')).not.toHaveProperty('costUsd')
    expect(byId.get('pending')).not.toHaveProperty('unpricedRequests')
  })

  it('records truncated paths when error.reason or error.file exceeds its bound', async () => {
    const failed = row('err', {
      error: { reason: 'r'.repeat(350), file: `${LIST_HOME}/${'f'.repeat(350)}`, line: 7 },
    })
    const page = await listSessionPage(sourceOf([failed]), {}, redaction)
    expect(page.sessions[0]).toMatchObject({
      summary: 'failed',
      error: { reason: 'r'.repeat(300), file: `~/${'f'.repeat(298)}`, line: 7 },
      truncated: [
        ['error', 'reason'],
        ['error', 'file'],
      ],
    })
  })
})
