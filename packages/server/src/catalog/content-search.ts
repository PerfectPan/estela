import type { SessionAdapters } from '@rivus/agent-kit/sessions'
import type { ListSessionsResult, SessionContentHit } from '@rivus/estela-rpc'
import type { IndexEvent, SessionIndex } from '@rivus/estela-runtime-node'
import type { Trace } from '@rivus/estela-schema'
import { TraceIds } from '@rivus/estela-core'
import * as z from 'zod/mini'
import { loadSession, type ShellPlatform } from '../sessions/load.ts'
import type { HomeRedaction } from '../sessions/redaction.ts'
import type { LiveRow } from './rows.ts'

type Index = NonNullable<SessionIndex['content']>
type Results = NonNullable<ListSessionsResult['content']>

// Why: the kit's summary pass has no event text. A full load can take several times the file size in memory.
const MAX_READ_BYTES = 32 * 1024 * 1024
const BATCH_MS = 80
const BATCH_SIZE = 64
const CONTEXT_CHARS = 48
const MATCH_CHARS = 80
const stringOutput = z.string()

/** Redact the whole value before either the index or the preview shortens it, even with ESTELA_REDACT=0. */
function* eventTexts(trace: Trace, redact: HomeRedaction): Iterable<IndexEvent> {
  const ids = new TraceIds(trace, id => redact.text(id) === id)
  for (const [position, event] of trace.events.entries()) {
    let raw: string | undefined
    switch (event.kind) {
      case 'assistant':
        raw = event.payload.text
        break
      case 'reasoning':
        raw = event.payload.redacted ? undefined : event.payload.text
        break
      case 'tool_result': {
        const output = event.payload.output
        if (output != null) {
          // Why: redact strings inside structured output and then labelled credentials in its JSON spelling.
          raw = z.safeParse(stringOutput, output).data ?? JSON.stringify(redact.value(output))
        }
        break
      }
      default:
        continue
    }
    // An earlier event with a repeated id has no address in the store.
    if (!raw || ids.findEvent(`@e${position}`) !== event.id) {
      continue
    }
    const text = redact
      .text(raw)
      .replace(/\p{Cc}/gu, ' ')
      .trim()
    if (text) {
      const { offset, length } = event.source
      yield { position, kind: event.kind, ts: event.ts, offset, length, text }
    }
  }
}

/** Slice only a bounded neighborhood. Keep the original case and never send the query back as session content. */
function excerpt(text: string, needle: RegExp): Pick<SessionContentHit, 'before' | 'match' | 'after'> | undefined {
  const found = needle.exec(text)
  if (!found) {
    return undefined
  }
  const start = found.index
  const end = start + found[0].length
  // Enough UTF-16 units to tell that one more code point precedes or follows the visible context.
  const units = 2 * (CONTEXT_CHARS + 1)
  const before = Array.from(text.slice(Math.max(0, start - units), start))
  const after = Array.from(text.slice(end, end + units))
  const match = Array.from(found[0])
  return {
    before: before.length > CONTEXT_CHARS ? `…${before.slice(-CONTEXT_CHARS).join('')}` : before.join(''),
    match: match.length > MATCH_CHARS ? `${match.slice(0, MATCH_CHARS).join('')}…` : found[0],
    after: after.length > CONTEXT_CHARS ? `${after.slice(0, CONTEXT_CHARS).join('')}…` : after.join(''),
  }
}

/**
 * One batch shared by concurrent queries. The browser asks again while it has an active search, so a cleared
 * search costs at most the rest of one batch and a launch without search never loads a transcript for indexing.
 */
export class ContentSearch {
  private readonly index: Index
  private readonly platform: ShellPlatform
  private readonly adapters: SessionAdapters | undefined
  private readonly redact: HomeRedaction
  private rows: ReadonlyMap<string, LiveRow> | undefined
  private waiting: LiveRow[] | undefined
  private batch: Promise<void> | undefined
  private reading: AbortController | undefined
  private stopped = false
  private skipped = 0

  constructor(index: Index, platform: ShellPlatform, adapters: SessionAdapters | undefined, redact: HomeRedaction) {
    this.index = index
    this.platform = platform
    this.adapters = adapters
    this.redact = redact
  }

  /** Only a completed discovery may authorize a read. A warm cache can still name deleted or changed sessions. */
  discovered(rows: ReadonlyMap<string, LiveRow>): void {
    this.rows = rows
  }

  close(): void {
    this.stopped = true
    this.reading?.abort()
    this.waiting = undefined
  }

  async search(query: string): Promise<Results> {
    const rows = this.rows
    if (!rows || this.stopped) {
      return { hits: [], pending: !this.stopped, skipped: this.skipped }
    }
    this.waiting ??= [...rows.values()].filter(row => !row.error).sort((a, b) => a.lastActiveAt - b.lastActiveAt)
    if (this.waiting.length || this.batch) {
      this.batch ??= this.advance(this.waiting).finally(() => {
        this.batch = undefined
      })
      await this.batch
    }
    return this.results(query, rows)
  }

  private results(query: string, rows: ReadonlyMap<string, LiveRow>): Results {
    const hits: SessionContentHit[] = []
    const needle = new RegExp(RegExp.escape(query), 'iu')
    if (!this.stopped) {
      for (const { traceId, size, mtimeMs, text, ...location } of this.index.search(query)) {
        const row = rows.get(traceId)
        if (!row || row.error || row.size !== size || row.mtimeMs !== mtimeMs) {
          continue
        }
        const snippet = excerpt(this.redact.text(text), needle)
        if (snippet) {
          hits.push({ traceId, ...location, ...snippet })
        }
      }
    }
    return { hits, pending: !!this.waiting?.length, skipped: this.skipped }
  }

  private async advance(waiting: LiveRow[]): Promise<void> {
    const until = performance.now() + BATCH_MS
    let loads = 0
    while (waiting.length && !this.stopped) {
      const row = waiting.pop()!
      if (row.error) {
        continue
      }
      if (row.size > MAX_READ_BYTES) {
        this.skipped++
        continue
      }
      try {
        if (this.index.has(row)) {
          continue
        }
        const controller = new AbortController()
        this.reading = controller
        const trace = await loadSession(row.target, {
          platform: this.platform,
          adapters: this.adapters,
          signal: controller.signal,
          onProgress: bytes => {
            if (bytes > MAX_READ_BYTES) {
              controller.abort()
            }
          },
        })
        if (controller.signal.aborted || !this.index.put(row, eventTexts(trace, this.redact))) {
          this.skipped++
        }
      } catch {
        // A failed load or cache write leaves the summary intact and is retried on a later launch.
        this.skipped++
      } finally {
        this.reading = undefined
      }
      loads++
      if (loads >= BATCH_SIZE || performance.now() >= until) {
        break
      }
    }
  }
}
