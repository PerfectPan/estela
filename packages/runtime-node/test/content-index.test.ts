import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { openSessionIndex, type IndexEvent, type SessionIndex } from '../src/index.ts'

const head = { agent: 'opencode', path: '/work/shared.db', traceId: 'a', sessionId: 'a', size: 0, mtimeMs: 100 }
const other = { ...head, traceId: 'b', sessionId: 'b' }
const event = (text: string, position = 1): IndexEvent => ({
  position,
  text,
  kind: 'assistant',
  ts: 42,
  offset: 12,
  length: 17,
})
const opened: SessionIndex[] = []
const homes: string[] = []

async function open(file?: string, summaryVersion = 1) {
  if (!file) {
    const home = await mkdtemp(join(tmpdir(), 'event-index-'))
    homes.push(home)
    file = join(home, 'index.sqlite')
  }
  const index = openSessionIndex({ file, summaryVersion })
  opened.push(index)
  index.putHeads([head, other])
  return index
}

afterEach(async () => {
  for (const index of opened.splice(0)) {
    index.close()
  }
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

describe('event search in the session index', () => {
  it('keeps one hit per session, treats operators literally and matches short Unicode substrings', async () => {
    const index = await open()
    const content = index.content!
    content.put(head, [event('Über 失败 "OR" %_'), event('Über again', 9)])
    content.put(other, [event('first'), event('second', 2)])
    for (const text of ['über', 'ÜB', '失败', '%_', '"OR"']) {
      expect([...content.search(text)]).toMatchObject([{ traceId: 'a', position: 1 }])
    }
    for (const text of ['" OR "*', 'first second', '\0', ' ']) {
      expect([...content.search(text)]).toEqual([])
    }
    expect(index.search('Über')).toEqual([])
  })

  it('caps redacted UTF-8 bytes per event and session without splitting characters, and stops after 256 events', async () => {
    const index = await open()
    const content = index.content!
    const text = '😁'.repeat(2047) + 'end😁outside'
    content.put(head, [
      event(text),
      ...Array.from({ length: 4 }, (_, i) => event(String(i).repeat(8192), i + 2)),
      event('past'),
    ])
    const first = [...content.search('end')][0]!
    expect(first.text).toBe('😁'.repeat(2047) + 'end')
    expect([...content.search('outside')]).toEqual([])
    expect([...content.search('222')]).toHaveLength(1)
    expect([...content.search('3')][0]?.text).toBe('3')
    expect([...content.search('past')]).toEqual([])
    content.put(
      other,
      Array.from({ length: 257 }, (_, i) => event(`marker-${i}`, i)),
    )
    expect([...content.search('marker-255')]).toHaveLength(1)
    expect([...content.search('marker-256')]).toEqual([])
  })

  it('ignores an invalid stored event and keeps the adjacent session when replacing a full rowid range', async () => {
    const index = await open()
    const content = index.content!
    content.put(
      head,
      Array.from({ length: 256 }, (_, i) => event('old body', i)),
    )
    content.put(other, [event('adjacent body')])
    content.put(head, [event('new body')])
    expect([...content.search('old body')]).toEqual([])
    expect([...content.search('body')]).toHaveLength(2)
    const db = new DatabaseSync(index.file)
    try {
      db.prepare('UPDATE event_search SET position = ? WHERE text = ?').run('bad', 'new body')
      expect([...content.search('body')]).toMatchObject([{ traceId: other.traceId }])
    } finally {
      db.close()
    }
  })

  it('keeps consecutive event rowids distinct above the safe integer range', async () => {
    const index = await open()
    const db = new DatabaseSync(index.file)
    try {
      // A session id of 2^45 is exact, but the second event's rowid (2^53 + 1) is not a safe JS number.
      db.prepare('UPDATE sessions SET id = ? WHERE trace_id = ?').run(2 ** 45, head.traceId)
    } finally {
      db.close()
    }
    const content = index.content!
    content.put(head, [event('first'), event('second', 2)])
    expect([...content.search('first')]).toMatchObject([{ position: 1 }])
    expect([...content.search('second')]).toMatchObject([{ position: 2 }])
    index.remove([head.traceId])
    expect([...content.search('second')]).toEqual([])
  })

  it('reuses positive and empty results, rejects stale writes and invalidates by session, version or removal', async () => {
    const index = await open()
    index.content!.put(head, [event('body A')])
    index.content!.put(other, [])
    const warm = await open(index.file)
    const content = warm.content!
    expect(content.has(head)).toBe(true)
    expect(content.has(other)).toBe(true)
    warm.putSummaries([{ ...head, title: 'renamed', summary: {}, prompts: ['title change'] }])
    expect([...content.search('body A')]).toHaveLength(1)
    const changed = { ...head, mtimeMs: 101 }
    warm.putHeads([changed])
    expect(content.has(changed)).toBe(false)
    expect(index.content!.put(head, [event('stale')])).toBe(false)
    expect([...content.search('body A')]).toEqual([])
    expect([...content.search('stale')]).toEqual([])
    expect(content.has(other)).toBe(true)
    content.put(other, [event('body B')])
    const upgraded = await open(index.file, 2)
    expect(upgraded.content!.has(other)).toBe(false)
    expect([...upgraded.content!.search('body B')]).toEqual([])
    warm.remove(['b'])
    expect([...content.search('body B')]).toEqual([])
    const db = new DatabaseSync(index.file)
    try {
      expect(db.prepare('SELECT count(*) AS n FROM event_search').get()?.n).toBe(0)
    } finally {
      db.close()
    }
  })
})
