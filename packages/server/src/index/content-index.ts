import type { StatementSync } from "node:sqlite";
import * as z from "zod/mini";
import type { IndexHead } from "./session-index-types.ts";

// Why: this also sets the stride of the FTS rowids. A change requires a layout bump.
const EVENTS_PER_SESSION = 256;
const EVENT_BYTES = 8 * 1024;
const SESSION_BYTES = 32 * 1024;
type Key = Pick<IndexHead, "traceId" | "size" | "mtimeMs">;
const sessionRow = z.object({ id: z.int() });
const eventRow = z.object({
  traceId: z.string(),
  size: z.number(),
  mtimeMs: z.number(),
  position: z.int().check(z.nonnegative()),
  kind: z.enum(["assistant", "reasoning", "tool_result"]),
  ts: z.number(),
  offset: z.number(),
  length: z.number(),
  text: z.string().check(z.maxLength(EVENT_BYTES))
});
export type IndexEvent = Omit<z.output<typeof eventRow>, keyof Key>;
const eventRowId = (sessionId: number, ordinal: number): bigint =>
  BigInt(sessionId) * BigInt(EVENTS_PER_SESSION) + BigInt(ordinal);

function bounded(events: Iterable<IndexEvent>): IndexEvent[] {
  const [rows, encoder, buffer] = [[] as IndexEvent[], new TextEncoder(), new Uint8Array(EVENT_BYTES)];
  let remaining = SESSION_BYTES;
  for (const ev of events) {
    // Why: encodeInto stops at a complete character even when only part of it would fit.
    const { read, written } = encoder.encodeInto(ev.text, buffer.subarray(0, remaining));
    if (!written) {
      break;
    }
    rows.push({ ...ev, text: ev.text.slice(0, read) });
    if (!(remaining -= written) || rows.length === EVENTS_PER_SESSION) {
      break;
    }
  }
  return rows;
}

export function createContentIndex(
  sql: (text: string) => StatementSync,
  tx: (write: () => void) => void,
  version: number
) {
  const remove = (id: number): void => {
    // Why: node:sqlite binds numbers as REAL. FTS5 needs INTEGER bounds to seek straight to this rowid range.
    sql("DELETE FROM event_search WHERE rowid >= ? AND rowid < ?").run(
      eventRowId(id, 0),
      eventRowId(id, EVENTS_PER_SESSION)
    );
  };
  const sessionId = (k: Key, withVersion = false): number | undefined =>
    z.safeParse(
      sessionRow,
      sql(
        `SELECT id FROM sessions WHERE trace_id = ? AND size = ? AND mtime = ?${withVersion ? " AND content_version = ?" : ""}`
      ).get(k.traceId, k.size, k.mtimeMs, ...(withVersion ? [version] : []))
    ).data?.id;
  return {
    remove,
    has: (k: Key): boolean => sessionId(k, true) !== undefined,
    put(k: Key, events: Iterable<IndexEvent>): boolean {
      const rows = bounded(events);
      let saved = false;
      tx(() => {
        const id = sessionId(k);
        if (id === undefined) {
          return;
        }
        remove(id);
        const ins = sql(
          "INSERT INTO event_search(rowid, position, kind, ts, source_offset, source_length, text) VALUES (?, ?, ?, ?, ?, ?, ?)"
        );
        rows.forEach(({ position, kind, ts, offset, length, text }, i) =>
          ins.run(eventRowId(id, i), position, kind, ts, offset, length, text)
        );
        sql("UPDATE sessions SET content_version = ? WHERE id = ?").run(version, id);
        saved = true;
      });
      return saved;
    },
    *search(query: string): Iterable<z.output<typeof eventRow>> {
      const text = query.replace(/\p{Cc}/gu, " ").trim();
      if (!text) {
        return;
      }
      const short = Array.from(text).length < 3;
      const pattern = short ? text.toLowerCase() : `"${text.replaceAll('"', '""')}"`;
      const rows = sql(
        `SELECT s.trace_id AS traceId, s.size, s.mtime AS mtimeMs, e.position, e.kind, e.ts, e.source_offset AS offset, e.source_length AS length, e.text
         FROM (SELECT rowid / ${EVENTS_PER_SESSION} AS session, min(rowid) AS first_hit FROM event_search
               WHERE ${short ? "instr(casefold(text), ?)" : "event_search MATCH ?"} GROUP BY session) hits
         JOIN sessions s ON s.id = hits.session JOIN event_search e ON e.rowid = hits.first_hit WHERE s.content_version = ?`
      ).iterate(pattern, version);
      for (const row of rows) {
        const hit = z.safeParse(eventRow, row).data;
        if (hit) {
          yield hit;
        }
      }
    }
  };
}
export type ContentIndex = ReturnType<typeof createContentIndex>;
