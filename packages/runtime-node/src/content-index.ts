import type { StatementSync } from 'node:sqlite'
import * as z from 'zod/mini'
import type { IndexHead } from './session-index-types.ts'

// Why: this also sets the stride of the FTS rowids. A change requires a layout bump.
const EVENTS_PER_SESSION = 256
const EVENT_BYTES = 8 * 1024
const SESSION_BYTES = 32 * 1024

type Key = Pick<IndexHead, 'traceId' | 'size' | 'mtimeMs'>

const sessionRow = z.object({ id: z.int() })
const eventRow = z.object({
  traceId: z.string(),
  size: z.number(),
  mtimeMs: z.number(),
  position: z.int().check(z.nonnegative()),
  kind: z.enum(['assistant', 'reasoning', 'tool_result']),
  ts: z.number(),
  offset: z.number(),
  length: z.number(),
  text: z.string().check(z.maxLength(EVENT_BYTES)),
})

/** A redacted event and its location in the ordered trace. No recorded id or source path. */
export type IndexEvent = Omit<z.output<typeof eventRow>, keyof Key>

function eventRowId(sessionId: number, ordinal: number): bigint {
  return BigInt(sessionId) * BigInt(EVENTS_PER_SESSION) + BigInt(ordinal)
}

function bounded(events: Iterable<IndexEvent>): IndexEvent[] {
  const rows: IndexEvent[] = []
  const encoder = new TextEncoder()
  const buffer = new Uint8Array(EVENT_BYTES)
  let remaining = SESSION_BYTES
  for (const event of events) {
    // Why: encodeInto stops at a complete character even when only part of it would fit.
    const { read, written } = encoder.encodeInto(event.text, buffer.subarray(0, remaining))
    if (!written) {
      break
    }
    rows.push({ ...event, text: event.text.slice(0, read) })
    remaining -= written
    if (!remaining || rows.length === EVENTS_PER_SESSION) {
      break
    }
  }
  return rows
}

export class ContentIndex {
  private readonly sql: (text: string) => StatementSync
  private readonly transaction: (write: () => void) => void
  private readonly version: number

  constructor(sql: (text: string) => StatementSync, transaction: (write: () => void) => void, version: number) {
    this.sql = sql
    this.transaction = transaction
    this.version = version
  }

  has(key: Key): boolean {
    const row = this.sql(
      'SELECT id FROM sessions WHERE trace_id = ? AND size = ? AND mtime = ? AND content_version = ?',
    ).get(key.traceId, key.size, key.mtimeMs, this.version)
    return z.safeParse(sessionRow, row).success
  }

  /** Called in the transaction which replaces or drops a head, even if that head no longer parses. */
  remove(id: number): void {
    // Why: node:sqlite binds numbers as REAL. FTS5 needs INTEGER bounds to seek straight to this rowid range.
    this.sql('DELETE FROM event_search WHERE rowid >= ? AND rowid < ?').run(
      eventRowId(id, 0),
      eventRowId(id, EVENTS_PER_SESSION),
    )
  }

  /** Commit even an empty set, but never attach a late read to a different session stamp. */
  put(key: Key, events: Iterable<IndexEvent>): boolean {
    const rows = bounded(events)
    let saved = false
    this.transaction(() => {
      const stored = this.sql('SELECT id FROM sessions WHERE trace_id = ? AND size = ? AND mtime = ?').get(
        key.traceId,
        key.size,
        key.mtimeMs,
      )
      const session = z.safeParse(sessionRow, stored).data
      if (!session) {
        return
      }
      this.remove(session.id)
      const insert = this.sql(
        'INSERT INTO event_search(rowid, position, kind, ts, source_offset, source_length, text) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      rows.forEach(({ position, kind, ts, offset, length, text }, i) =>
        insert.run(eventRowId(session.id, i), position, kind, ts, offset, length, text),
      )
      this.sql('UPDATE sessions SET content_version = ? WHERE id = ?').run(this.version, session.id)
      saved = true
    })
    return saved
  }

  /** Iterate just the first matching event of each session so a common word never materializes every body. */
  *search(query: string): Iterable<z.output<typeof eventRow>> {
    const text = query.replace(/\p{Cc}/gu, ' ').trim()
    if (!text) {
      return
    }
    const short = Array.from(text).length < 3
    const pattern = short ? text.toLowerCase() : `"${text.replaceAll('"', '""')}"`
    const rows = this.sql(
      `SELECT s.trace_id AS traceId, s.size, s.mtime AS mtimeMs, e.position, e.kind, e.ts,
              e.source_offset AS offset, e.source_length AS length, e.text
       FROM (
         SELECT rowid / ${EVENTS_PER_SESSION} AS session, min(rowid) AS first_hit
         FROM event_search WHERE ${short ? 'instr(casefold(text), ?)' : 'event_search MATCH ?'}
         GROUP BY session
       ) hits JOIN sessions s ON s.id = hits.session JOIN event_search e ON e.rowid = hits.first_hit
       WHERE s.content_version = ?`,
    ).iterate(pattern, this.version)
    for (const row of rows) {
      const hit = z.safeParse(eventRow, row).data
      if (hit) {
        yield hit
      }
    }
  }
}
