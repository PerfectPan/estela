import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { openSessionIndex } from './session-index.ts'
import type { IndexSummary } from './session-index-types.ts'

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function tempFile(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'session-index-rate-'))
  dirs.push(dir)
  return join(dir, 'index.sqlite')
}

function summary(partial: Partial<IndexSummary> & Pick<IndexSummary, 'traceId' | 'path'>): IndexSummary {
  return {
    agent: 'claude-code',
    size: 10,
    mtimeMs: 1_000,
    title: 'Fix the auth refresh',
    summary: { turns: 2, requests: 4 },
    prompts: [],
    ...partial,
  }
}

describe('session index tokensPerSecond', () => {
  it('keeps the rate as a fractional number, absent as absent, and a real 0 as 0', async () => {
    const file = await tempFile()
    const index = openSessionIndex({ summaryVersion: 1, file })
    index.putSummaries([
      summary({
        traceId: 'a',
        path: '/logs/a.jsonl',
        lastActiveAt: 3_000,
        summary: { requests: 2, tokensPerSecond: 42.5 },
      }),
      summary({ traceId: 'b', path: '/logs/b.jsonl', lastActiveAt: 2_000, summary: { requests: 1 } }),
      summary({
        traceId: 'c',
        path: '/logs/c.jsonl',
        lastActiveAt: 1_000,
        summary: { requests: 1, tokensPerSecond: 0 },
      }),
    ])
    index.close()
    const again = openSessionIndex({ summaryVersion: 1, file })
    expect(again.get('a', 10, 1_000)?.tokensPerSecond).toBe(42.5)
    expect(again.get('b', 10, 1_000)).not.toHaveProperty('tokensPerSecond')
    expect(again.get('c', 10, 1_000)?.tokensPerSecond).toBe(0)
    expect(again.rows().map(row => row.summary?.tokensPerSecond)).toEqual([42.5, undefined, 0])
    again.close()
    const raw = new DatabaseSync(file)
    expect(raw.prepare('SELECT tokens_per_second FROM sessions ORDER BY last_active_at DESC').all()).toEqual([
      { tokens_per_second: 42.5 },
      { tokens_per_second: null },
      { tokens_per_second: 0 },
    ])
    raw.close()
  })

  it('drops the rate with the rest of the cached summary when the head changes', async () => {
    const file = await tempFile()
    const index = openSessionIndex({ summaryVersion: 1, file })
    index.putSummaries([
      summary({ traceId: 'a', path: '/logs/a.jsonl', summary: { requests: 2, tokensPerSecond: 42.5 } }),
    ])
    index.putHeads([{ traceId: 'a', agent: 'claude-code', path: '/logs/a.jsonl', size: 11, mtimeMs: 1_000 }])
    expect(index.get('a', 11, 1_000)).toBeUndefined()
    index.close()
  })

  it('rebuilds an index at layout 5, which has no tokens_per_second column, instead of reading it', async () => {
    const file = await tempFile()
    const index = openSessionIndex({ summaryVersion: 1, file })
    index.putSummaries([summary({ traceId: 'a', path: '/logs/a.jsonl', title: 'Fix the auth refresh' })])
    index.close()
    // Layout 5: the same tables without the rate column, which `ALTER TABLE ADD COLUMN` would otherwise have to add.
    const raw = new DatabaseSync(file)
    raw.exec('ALTER TABLE sessions DROP COLUMN tokens_per_second; PRAGMA user_version = 5')
    raw.close()
    const rebuilt = openSessionIndex({ summaryVersion: 1, file })
    expect(rebuilt.enabled).toBe(true)
    expect(rebuilt.rows()).toEqual([])
    expect(rebuilt.search('Fix')).toEqual([])
    rebuilt.putSummaries([summary({ traceId: 'b', path: '/logs/b.jsonl', summary: { turns: 1, tokensPerSecond: 50 } })])
    expect(rebuilt.get('b', 10, 1_000)?.tokensPerSecond).toBe(50)
    expect(rebuilt.search('Fix')).toEqual(['b'])
    rebuilt.close()
    const check = new DatabaseSync(file)
    expect(check.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 })
    expect(check.prepare('SELECT tokens_per_second FROM sessions WHERE trace_id = ?').get('b')).toEqual({
      tokens_per_second: 50,
    })
    check.close()
  })
})
