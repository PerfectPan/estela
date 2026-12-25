import type { StatementSync } from "node:sqlite";
import { homedir } from "node:os";
import { join } from "node:path";
import { compact } from "@rivus/estela-kernel";
import * as z from "zod/mini";
import { createContentIndex } from "./content-index.ts";
import { isTransient, openDatabase } from "./session-index-schema.ts";
import type {
  IndexHead,
  IndexRow,
  OpenIndexOptions,
  SessionIndexHandle,
  StoredSummary
} from "./session-index-types.ts";

export const PROMPT_LIMIT = 200;
export const PROMPT_CHARS = 500;
/** @internal */
export const sessionIndexFile = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir()
): string => join(env.XDG_CACHE_HOME || join(home, ".cache"), "rivus-estela", "index.sqlite");

const SUMMARY_COLUMNS = [
  ["turns", "turns"],
  ["requests", "requests"],
  ["tokens_in", "inputTokens"],
  ["tokens_out", "outputTokens"],
  ["tokens_per_second", "tokensPerSecond"],
  ["duration_ms", "durationMs"],
  ["compactions", "compactions"],
  ["subagents", "subagents"],
  ["failed_tools", "failedTools"]
] as const;
const HEAD_KEYS = ["sessionId", "title", "cwd", "firstPrompt", "startedAt", "lastActiveAt"] as const;
const HEAD_COLS = [
  "path",
  "trace_id",
  "agent",
  "size",
  "mtime",
  "session_id",
  "title",
  "cwd",
  "first_prompt",
  "started_at",
  "last_active_at"
];
const UPSERT_HEAD = `INSERT INTO sessions (${HEAD_COLS.join(", ")}) VALUES (${HEAD_COLS.map(() => "?").join(", ")}) ON CONFLICT(trace_id) DO UPDATE SET ${HEAD_COLS.filter(
  (c) => c !== "trace_id"
)
  .map((c) => `${c} = excluded.${c}`)
  .join(", ")}`;
const CLEAR_SUMMARY = `UPDATE sessions SET content_version = NULL, summary_version = NULL, ${SUMMARY_COLUMNS.map(([c]) => `${c} = NULL`).join(", ")}, context_shape = NULL, cost_usd = NULL, cost_unpriced = NULL, cost_prices = NULL WHERE trace_id = ?`;
const SET_SUMMARY = `UPDATE sessions SET summary_version = ?, ${SUMMARY_COLUMNS.map(([c]) => `${c} = ?`).join(", ")}, context_shape = ?, cost_usd = ?, cost_unpriced = ?, cost_prices = ? WHERE trace_id = ?`;

const [textCol, numCol] = [z.nullable(z.string()), z.nullable(z.number())];
const headRow = z.object({
  id: z.int(),
  trace_id: z.string(),
  agent: z.string(),
  path: z.string(),
  size: z.number(),
  mtime: z.number(),
  session_id: textCol,
  title: textCol,
  cwd: textCol,
  first_prompt: textCol,
  started_at: numCol,
  last_active_at: numCol
});
const summaryRow = z.object({
  summary_version: numCol,
  turns: numCol,
  requests: numCol,
  tokens_in: numCol,
  tokens_out: numCol,
  tokens_per_second: numCol,
  duration_ms: numCol,
  compactions: numCol,
  subagents: numCol,
  failed_tools: numCol,
  context_shape: textCol,
  cost_usd: numCol,
  cost_unpriced: numCol,
  cost_prices: textCol
});
const [idRow, traceIdRow, promptRow, contextShape] = [
  z.object({ id: z.number() }),
  z.object({ trace_id: z.string() }),
  z.object({ text: z.string() }),
  z.array(z.number())
];
const HEAD_SELECT = Object.keys(headRow.shape).join(", ");
const SUMMARY_SELECT = Object.keys(summaryRow.shape).join(", ");
const clip = (text: string): string => text.slice(0, PROMPT_CHARS);
const traceIdsOf = (rows: readonly unknown[]): string[] =>
  rows.flatMap((r) => z.safeParse(traceIdRow, r).data?.trace_id ?? []);

const headOf = (r: z.output<typeof headRow>): IndexHead =>
  compact({
    traceId: r.trace_id,
    agent: r.agent,
    path: r.path,
    size: r.size,
    mtimeMs: r.mtime,
    sessionId: r.session_id || undefined,
    title: r.title || undefined,
    cwd: r.cwd || undefined,
    firstPrompt: r.first_prompt || undefined,
    startedAt: r.started_at ?? undefined,
    lastActiveAt: r.last_active_at ?? undefined
  });

function contextShapeOf(stored: string): number[] | undefined {
  try {
    return z.safeParse(contextShape, JSON.parse(stored)).data;
  } catch {
    return undefined;
  }
}

function parseStoredSummary(stored: unknown, version: number): StoredSummary | undefined {
  const row = z.safeParse(summaryRow, stored).data;
  if (row?.summary_version !== version) {
    return undefined;
  }
  const summary: StoredSummary = {};
  for (const [col, key] of SUMMARY_COLUMNS) {
    if (row[col] !== null) {
      summary[key] = row[col];
    }
  }
  const shape = row.context_shape === null ? undefined : contextShapeOf(row.context_shape);
  const cost: StoredSummary["cost"] =
    row.cost_prices === null
      ? undefined
      : row.cost_usd !== null
        ? { status: "priced", prices: row.cost_prices, usd: row.cost_usd, unpriced: row.cost_unpriced ?? 0 }
        : row.cost_unpriced !== null
          ? { status: "none", prices: row.cost_prices, unpriced: row.cost_unpriced }
          : { status: "no-usage", prices: row.cost_prices };
  return compact({ ...summary, contextShape: shape, cost });
}

function searchSessions(sql: (text: string) => StatementSync, query: string): string[] | undefined {
  const text = query.replace(/\p{Cc}/gu, " ").trim();
  if (!text) {
    return undefined;
  }
  try {
    if (Array.from(text).length < 3) {
      const pattern = `%${text.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      // Two plain `?` parameters: early Node 24 releases (24.0) cannot bind a positional argument to `?1`.
      return traceIdsOf(
        sql(
          `SELECT trace_id FROM sessions WHERE casefold(title) LIKE ? ESCAPE '\\' OR trace_id IN (SELECT trace_id FROM prompts WHERE casefold(text) LIKE ? ESCAPE '\\') ORDER BY last_active_at DESC`
        ).all(pattern, pattern)
      );
    }
    return traceIdsOf(
      sql(
        `SELECT sessions.trace_id AS trace_id FROM search JOIN sessions ON sessions.id = search.rowid WHERE search MATCH ? ORDER BY sessions.last_active_at DESC`
      ).all(`"${text.replaceAll('"', '""')}"`)
    );
  } catch (error) {
    return isTransient(error) ? undefined : [];
  }
}

export function openSessionIndex(options: OpenIndexOptions): SessionIndexHandle {
  const file = options.file ?? sessionIndexFile(options.env ?? process.env, options.homeDir ?? homedir());
  if (options.enabled === false) {
    return { status: "disabled", file };
  }
  let db;
  try {
    db = openDatabase(file);
  } catch (error) {
    return { status: "unavailable", file, reason: error instanceof Error ? error.message : String(error) };
  }
  const version = options.summaryVersion;
  const statements = new Map<string, StatementSync>();
  // Known-union narrowing: `value` is node:sqlite's `SQLOutputValue`; only text is folded (SQLite lower() is ASCII-only).
  db.function("casefold", { deterministic: true }, (value) =>
    typeof value === "string" ? value.toLowerCase() : value
  );
  const sql = (text: string): StatementSync => {
    const cached = statements.get(text);
    if (cached) {
      return cached;
    }
    const stmt = db.prepare(text);
    // Event rowids can exceed safe integers on write statements; keep SELECT results as numbers for schemas.
    if (stmt.columns().length === 0) {
      stmt.setReadBigInts(true);
    }
    statements.set(text, stmt);
    return stmt;
  };
  const tx = (fn: () => void): void => {
    db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  const batch = <T>(rows: readonly T[], fn: () => void): void => {
    if (rows.length > 0) {
      tx(fn);
    }
  };
  const content = createContentIndex(sql, tx, version);
  const summaryOf = (stored: unknown): StoredSummary | undefined => parseStoredSummary(stored, version);
  const drop = (found: readonly unknown[]): void => {
    for (const id of found.flatMap((r) => z.safeParse(idRow, r).data?.id ?? [])) {
      content.remove(id);
      sql("DELETE FROM search WHERE rowid = ?").run(id);
      sql("DELETE FROM prompts WHERE trace_id IN (SELECT trace_id FROM sessions WHERE id = ?)").run(id);
      sql("DELETE FROM sessions WHERE id = ?").run(id);
    }
  };
  const rewriteSearch = (traceId: string, title: string | undefined, prompts: readonly string[]): void => {
    const id = z.safeParse(idRow, sql("SELECT id FROM sessions WHERE trace_id = ?").get(traceId)).data?.id;
    if (id === undefined) {
      return;
    }
    sql("DELETE FROM search WHERE rowid = ?").run(id);
    if (title || prompts.length > 0) {
      sql("INSERT INTO search (rowid, title, prompts) VALUES (?, ?, ?)").run(id, title ?? "", prompts.join("\n"));
    }
  };
  const savePrompts = (traceId: string, title: string | undefined, prompts: readonly string[]): void => {
    sql("DELETE FROM prompts WHERE trace_id = ?").run(traceId);
    const ins = sql("INSERT INTO prompts (trace_id, seq, text) VALUES (?, ?, ?)");
    prompts.forEach((text, seq) => ins.run(traceId, seq, text));
    rewriteSearch(traceId, title, prompts);
  };
  const writeHead = (row: IndexHead): void => {
    const found = sql(`SELECT ${HEAD_SELECT} FROM sessions WHERE trace_id = ?`).get(row.traceId);
    const stored = z.safeParse(headRow, found).data;
    if (found && !stored) {
      drop([found]);
    }
    const next = { ...row, ...(row.firstPrompt ? { firstPrompt: clip(row.firstPrompt) } : {}) };
    const existing = stored ? headOf(stored) : undefined;
    const sameKey =
      existing !== undefined &&
      existing.size === row.size &&
      existing.mtimeMs === row.mtimeMs &&
      existing.traceId === row.traceId;
    if (sameKey && HEAD_KEYS.every((k) => existing[k] === next[k])) {
      return;
    }
    sql(UPSERT_HEAD).run(
      row.path,
      row.traceId,
      row.agent,
      row.size,
      row.mtimeMs,
      ...HEAD_KEYS.map((k) => next[k] ?? null)
    );
    if (sameKey) {
      const prompts = sql("SELECT text FROM prompts WHERE trace_id = ? ORDER BY seq")
        .all(row.traceId)
        .flatMap((r) => z.safeParse(promptRow, r).data?.text ?? []);
      rewriteSearch(row.traceId, next.title, prompts);
      return;
    }
    if (stored) {
      content.remove(stored.id);
    }
    sql(CLEAR_SUMMARY).run(row.traceId);
    savePrompts(row.traceId, next.title, next.firstPrompt ? [next.firstPrompt] : []);
  };

  return {
    status: "open",
    file,
    content,
    rows() {
      const [out, bad]: [IndexRow[], number[]] = [[], []];
      for (const row of sql(
        `SELECT ${HEAD_SELECT}, ${SUMMARY_SELECT} FROM sessions ORDER BY last_active_at DESC`
      ).all()) {
        const head = z.safeParse(headRow, row).data;
        if (!head) {
          const id = z.safeParse(idRow, row).data?.id;
          if (id !== undefined) {
            bad.push(id);
          }
          continue;
        }
        const summary = summaryOf(row);
        out.push(summary ? { ...headOf(head), summary } : headOf(head));
      }
      if (bad.length > 0) {
        try {
          tx(() => {
            const sel = sql(`SELECT ${HEAD_SELECT} FROM sessions WHERE id = ?`);
            drop(bad.map((id) => sel.get(id)).filter((r) => r !== undefined && !z.safeParse(headRow, r).success));
          });
        } catch {
          // Optional cleanup: damaged rows stay hidden and get dropped when discover writes their trace id.
        }
      }
      return out;
    },
    get: (traceId, size, mtimeMs) =>
      summaryOf(
        sql(`SELECT ${SUMMARY_SELECT} FROM sessions WHERE trace_id = ? AND size = ? AND mtime = ?`).get(
          traceId,
          size,
          mtimeMs
        )
      ),
    remove: (traceIds) =>
      batch(traceIds, () => drop(traceIds.map((id) => sql("SELECT id FROM sessions WHERE trace_id = ?").get(id)))),
    putHeads: (rows) => batch(rows, () => rows.forEach(writeHead)),
    putSummaries: (rows) =>
      batch(rows, () => {
        for (const row of rows) {
          writeHead(row);
          const prompts = row.prompts.slice(0, PROMPT_LIMIT).map(clip).filter(Boolean);
          const { contextShape: shape, cost } = row.summary;
          sql(SET_SUMMARY).run(
            version,
            ...SUMMARY_COLUMNS.map(([, k]) => row.summary[k] ?? null),
            shape ? JSON.stringify(shape) : null,
            cost?.status === "priced" ? cost.usd : null,
            cost && cost.status !== "no-usage" ? cost.unpriced : null,
            cost?.prices ?? null,
            row.traceId
          );
          savePrompts(row.traceId, row.title, prompts);
        }
      }),
    search: (query) => searchSessions(sql, query),
    close: () => db.close()
  };
}
