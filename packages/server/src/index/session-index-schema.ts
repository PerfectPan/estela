import { chmodSync, closeSync, existsSync, fchmodSync, mkdirSync, openSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import * as z from "zod/mini";
import { errnoCode } from "../sessions/read-failure.ts";

const [INDEX_LAYOUT_VERSION, BUSY_TIMEOUT_MS, IOERR_CODE, STALE_LOCK_MS, LOCK_WAIT_MS] = [7, 200, 10, 10_000, 5_000];
const [BROKEN_CODES, BUSY_CODES] = [new Set([11, 26]), new Set([5, 6])];
class LayoutMismatch extends Error {}
const [sqliteError, versionRow, countRow] = [
  z.object({ errcode: z.number() }),
  z.object({ user_version: z.number() }),
  z.object({ n: z.number() })
];

/** @internal */
export const sqliteErrcode = (error: unknown): number | undefined => z.safeParse(sqliteError, error).data?.errcode;
const hasPrimary =
  (codes: ReadonlySet<number>) =>
  (error: unknown): boolean => {
    const code = sqliteErrcode(error);
    return code !== undefined && codes.has(code & 0xff);
  };
/** @internal */
export const isBroken = hasPrimary(BROKEN_CODES);
/** @internal */
export const isBusy = hasPrimary(BUSY_CODES);
export const isTransient = (error: unknown): boolean =>
  isBusy(error) || ((sqliteErrcode(error) ?? -1) & 0xff) === IOERR_CODE;
const needsRebuild = (error: unknown): boolean => isBroken(error) || error instanceof LayoutMismatch;
const isOpenElsewhere = (error: unknown): boolean =>
  process.platform === "win32" && ["EPERM", "EBUSY"].includes(errnoCode(error) ?? "");
function touchPrivate(file: string): void {
  const fd = openSync(file, "a", 0o600);
  try {
    fchmodSync(fd, 0o600);
  } finally {
    closeSync(fd);
  }
}
const readVersion = (db: DatabaseSync): number =>
  z.safeParse(versionRow, db.prepare("PRAGMA user_version").get()).data?.user_version ?? 0;
const isEmpty = (db: DatabaseSync): boolean =>
  z.safeParse(countRow, db.prepare("SELECT count(*) AS n FROM sqlite_master").get()).data?.n === 0;
const withWal = (db: DatabaseSync): DatabaseSync => {
  try {
    db.exec("PRAGMA journal_mode = WAL");
  } catch {
    // Busy: the next open tries again.
  }
  return db;
};
const SCHEMA_SQL = `
  CREATE TABLE sessions (id INTEGER PRIMARY KEY, path TEXT NOT NULL, trace_id TEXT NOT NULL UNIQUE, agent TEXT NOT NULL, size INTEGER NOT NULL, mtime REAL NOT NULL, session_id TEXT, title TEXT, cwd TEXT, first_prompt TEXT, started_at INTEGER, last_active_at INTEGER, summary_version INTEGER, content_version INTEGER, turns INTEGER, requests INTEGER, tokens_in INTEGER, tokens_out INTEGER, tokens_per_second REAL, duration_ms INTEGER, compactions INTEGER, subagents INTEGER, failed_tools INTEGER, context_shape TEXT, cost_usd REAL, cost_unpriced INTEGER, cost_prices TEXT);
  CREATE TABLE prompts (trace_id TEXT NOT NULL, seq INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (trace_id, seq));
  CREATE VIRTUAL TABLE search USING fts5(title, prompts, tokenize = 'trigram');
  CREATE VIRTUAL TABLE event_search USING fts5(text, position UNINDEXED, kind UNINDEXED, ts UNINDEXED, source_offset UNINDEXED, source_length UNINDEXED, tokenize = 'trigram');
  PRAGMA user_version = ${INDEX_LAYOUT_VERSION};`;

function prepare(file: string): DatabaseSync {
  const db = new DatabaseSync(file, { timeout: BUSY_TIMEOUT_MS });
  try {
    if (readVersion(db) === INDEX_LAYOUT_VERSION) {
      return withWal(db);
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const version = readVersion(db);
      if (version === 0 && isEmpty(db)) {
        db.exec(SCHEMA_SQL);
      } else if (version !== INDEX_LAYOUT_VERSION) {
        throw new LayoutMismatch(`index layout ${version}, expected ${INDEX_LAYOUT_VERSION}`);
      }
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) {
        db.exec("ROLLBACK");
      }
      throw error;
    }
    return withWal(db);
  } catch (error) {
    db.close();
    throw error;
  }
}

function rebuildUnderLock(file: string, lock: string): DatabaseSync | undefined {
  try {
    closeSync(openSync(lock, "wx", 0o600));
  } catch (error) {
    if (errnoCode(error) !== "EEXIST") {
      throw error;
    }
    if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > STALE_LOCK_MS) {
      rmSync(lock, { force: true });
    }
    return undefined;
  }
  try {
    try {
      return prepare(file);
    } catch (error) {
      if (!needsRebuild(error)) {
        throw error;
      }
    }
    // Side files first, DB last, so another process opening after DB removal never loses its new -wal/-shm.
    ["-wal", "-shm", "-journal", ""].forEach((suffix) => rmSync(`${file}${suffix}`, { force: true }));
    touchPrivate(file);
    return prepare(file);
  } finally {
    rmSync(lock, { force: true });
  }
}

/** Opens the 0700/0600 SQLite cache with WAL, concurrent schema creation, and exclusive-lock corrupt/layout rebuilds. */
export function openDatabase(file: string): DatabaseSync {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  chmodSync(dirname(file), 0o700);
  touchPrivate(file);
  const [lock, deadline] = [`${file}.lock`, Date.now() + LOCK_WAIT_MS];
  for (;;) {
    let failure: unknown;
    try {
      return prepare(file);
    } catch (error) {
      failure = error;
    }
    const rebuilding = existsSync(lock);
    if (!rebuilding && needsRebuild(failure)) {
      try {
        const rebuilt = rebuildUnderLock(file, lock);
        if (rebuilt) {
          return rebuilt;
        }
      } catch (error) {
        if (!isTransient(error) && !isOpenElsewhere(error)) {
          throw error;
        }
        failure = error;
      }
    } else if (!rebuilding && !isTransient(failure)) {
      throw failure;
    }
    if (Date.now() > deadline) {
      throw rebuilding ? new Error(`index rebuild is locked by another process (${lock})`) : failure;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
}
