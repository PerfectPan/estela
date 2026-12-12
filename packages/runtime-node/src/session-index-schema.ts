import { chmodSync, closeSync, existsSync, fchmodSync, mkdirSync, openSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import * as z from 'zod/mini'

/** Bump when the table layout changes. A different `user_version` is deleted and rebuilt. */
const INDEX_LAYOUT_VERSION = 7
/**
 * node:sqlite is synchronous: a busy wait blocks the event loop. Under WAL, readers never
 * wait; a writer waits at most this long for another process's write lock, then gives up
 * (the caller skips that write; the index is a cache).
 */
const BUSY_TIMEOUT_MS = 200
/** SQLITE_CORRUPT and SQLITE_NOTADB, matched as primary codes (so SQLITE_CORRUPT_VTAB, 267, is corrupt too). */
const BROKEN_CODES = new Set([11, 26])
/**
 * SQLITE_BUSY and SQLITE_LOCKED, matched as primary codes: node:sqlite reports extended ones, and
 * a reader that opens while another process converts the file to WAL or recovers it gets
 * SQLITE_BUSY_RECOVERY (261). Another process holds the lock; open again.
 */
const BUSY_CODES = new Set([5, 6])
/**
 * SQLITE_IOERR, matched by the primary code. During a concurrent rebuild another process deletes
 * the database a reader still has open, which surfaces as I/O errors (SQLITE_IOERR_WRITE among
 * them) until the next open resolves the path anew.
 */
const IOERR_CODE = 10
/** A rebuild lock older than this is left over from a crashed process. */
const STALE_LOCK_MS = 10_000
/** How long an open waits for another process's rebuild or write lock before it gives up. */
const LOCK_WAIT_MS = 5_000

/**
 * Create `file` if missing and make it 0600 through the open descriptor: a path-based chmod can
 * race with another process deleting the file for a rebuild.
 */
function touchPrivate(file: string): void {
  const fd = openSync(file, 'a', 0o600)
  try {
    fchmodSync(fd, 0o600)
  } finally {
    closeSync(fd)
  }
}

class LayoutMismatch extends Error {}

const sqliteError = z.object({ errcode: z.number() })
const fileExists = z.object({ code: z.literal('EEXIST') })
const fileInUse = z.object({ code: z.enum(['EPERM', 'EBUSY']) })
const versionRow = z.object({ user_version: z.number() })
const countRow = z.object({ n: z.number() })

/**
 * The SQLite result code node:sqlite sets on its errors (extended codes included); `undefined` for other errors.
 * @internal
 */
export function sqliteErrcode(error: unknown): number | undefined {
  return z.safeParse(sqliteError, error).data?.errcode
}

/** The primary result code: the low byte of an extended one (`SQLITE_BUSY_RECOVERY` is 261, `SQLITE_BUSY` 5). */
function primaryCode(error: unknown): number | undefined {
  const code = sqliteErrcode(error)
  return code === undefined ? undefined : code & 0xff
}

/** @internal */
export function isBroken(error: unknown): boolean {
  const code = primaryCode(error)
  return code !== undefined && BROKEN_CODES.has(code)
}

/**
 * Another process holds the write lock or is recovering the database (hot journal, WAL): wait and retry.
 * @internal
 */
export function isBusy(error: unknown): boolean {
  const code = primaryCode(error)
  return code !== undefined && BUSY_CODES.has(code)
}

/**
 * A disturbance that a fresh open does not see again: the busy codes, or an I/O error from another
 * process's concurrent rebuild deleting the file this one still has open. The open loop retries
 * these until its deadline; a genuine disk problem keeps failing and the caller runs without the
 * index.
 */
export function isTransient(error: unknown): boolean {
  return isBusy(error) || primaryCode(error) === IOERR_CODE
}

/**
 * Windows refuses to delete a file that another process has open (SQLite opens it without
 * `FILE_SHARE_DELETE`), so a rebuild's delete fails with EPERM or EBUSY while another process holds
 * the broken file. A process in this open loop lets go before its next try; one that keeps the file
 * open (an older Estela still running) holds it past `LOCK_WAIT_MS`, and the opener then runs
 * without the index, as it would after a real permission error. Node reports a file in use as
 * EPERM too, so EPERM cannot be left out. On POSIX these codes are real permission problems.
 */
function isOpenElsewhere(error: unknown): boolean {
  return process.platform === 'win32' && z.safeParse(fileInUse, error).success
}

/** 0 when the pragma returns no number: `prepare` then creates the schema in an empty file or rebuilds the file. */
function readVersion(db: DatabaseSync): number {
  return z.safeParse(versionRow, db.prepare('PRAGMA user_version').get()).data?.user_version ?? 0
}

function isEmpty(db: DatabaseSync): boolean {
  return z.safeParse(countRow, db.prepare('SELECT count(*) AS n FROM sqlite_master').get()).data?.n === 0
}

function createSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE sessions (
      id INTEGER PRIMARY KEY,
      path TEXT NOT NULL,
      trace_id TEXT NOT NULL UNIQUE,
      agent TEXT NOT NULL,
      size INTEGER NOT NULL,
      mtime REAL NOT NULL,
      session_id TEXT,
      title TEXT,
      cwd TEXT,
      first_prompt TEXT,
      started_at INTEGER,
      last_active_at INTEGER,
      summary_version INTEGER,
      content_version INTEGER,
      turns INTEGER,
      requests INTEGER,
      tokens_in INTEGER,
      tokens_out INTEGER,
      tokens_per_second REAL,
      duration_ms INTEGER,
      compactions INTEGER,
      subagents INTEGER,
      failed_tools INTEGER,
      context_shape TEXT,
      cost_usd REAL,
      cost_unpriced INTEGER,
      cost_prices TEXT
    );
    CREATE TABLE prompts (
      trace_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      text TEXT NOT NULL,
      PRIMARY KEY (trace_id, seq)
    );
    -- One row per session; rowid = sessions.id. Prompts are joined with newlines.
    CREATE VIRTUAL TABLE search USING fts5(
      title,
      prompts,
      tokenize = 'trigram'
    );
    CREATE VIRTUAL TABLE event_search USING fts5(
      text,
      position UNINDEXED,
      kind UNINDEXED,
      ts UNINDEXED,
      source_offset UNINDEXED,
      source_length UNINDEXED,
      tokenize = 'trigram'
    );
    PRAGMA user_version = ${INDEX_LAYOUT_VERSION};
  `)
}

/** WAL: readers do not wait for a writer in another process. Kept as it is when another process is switching. */
function withWal(db: DatabaseSync): DatabaseSync {
  try {
    db.exec('PRAGMA journal_mode = WAL')
  } catch {
    // Busy: the next open tries again.
  }
  return db
}

/**
 * Side files first, the database last: a process that opens the path after the database is gone
 * creates its own `-wal` and `-shm`, and they must not be deleted under it.
 */
function removeDatabase(file: string): void {
  for (const suffix of ['-wal', '-shm', '-journal', '']) {
    rmSync(`${file}${suffix}`, { force: true })
  }
}

function prepare(file: string): DatabaseSync {
  const db = new DatabaseSync(file, { timeout: BUSY_TIMEOUT_MS })
  try {
    if (readVersion(db) === INDEX_LAYOUT_VERSION) {
      return withWal(db)
    }
    db.exec('BEGIN IMMEDIATE')
    try {
      // Read again under the write lock: another process may have created the schema.
      const version = readVersion(db)
      if (version === 0 && isEmpty(db)) {
        createSchema(db)
      } else if (version !== INDEX_LAYOUT_VERSION) {
        throw new LayoutMismatch(`index layout ${version}, expected ${INDEX_LAYOUT_VERSION}`)
      }
      db.exec('COMMIT')
    } catch (error) {
      // SQLite may have rolled back already (a busy or I/O error); keep the first error.
      if (db.isTransaction) {
        db.exec('ROLLBACK')
      }
      throw error
    }
    return withWal(db)
  } catch (error) {
    db.close()
    throw error
  }
}

/**
 * Delete and rebuild under an exclusive-create lock file, so two processes never delete each
 * other's fresh index. `undefined` when another process holds the lock: the caller waits and
 * opens again. A lock older than `STALE_LOCK_MS` is left over from a crashed process.
 */
function rebuildUnderLock(file: string, lock: string): DatabaseSync | undefined {
  try {
    closeSync(openSync(lock, 'wx', 0o600))
  } catch (error) {
    if (!z.safeParse(fileExists, error).success) {
      throw error
    }
    const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())
    if (age > STALE_LOCK_MS) {
      rmSync(lock, { force: true })
    }
    return undefined
  }
  try {
    // Another process may have rebuilt it between this one's failed open and the lock.
    try {
      return prepare(file)
    } catch (error) {
      if (!isBroken(error) && !(error instanceof LayoutMismatch)) {
        throw error
      }
    }
    removeDatabase(file)
    touchPrivate(file)
    return prepare(file)
  } finally {
    rmSync(lock, { force: true })
  }
}

/**
 * Open the index at `file`: the directory is 0700 (also when it already exists) and the file
 * 0600 before SQLite touches it; SQLite gives `-wal` and `-shm` the database file's mode.
 * The schema is created inside `BEGIN IMMEDIATE`, so two processes opening a fresh cache at
 * once end with one schema. The file is rebuilt only when it is not a database, is corrupt, or
 * has another layout version, and only by the process holding `<file>.lock`; the
 * others wait for that lock to go and open again. A busy or I/O error from a concurrent rebuild,
 * or a Windows delete refused while another process has the file open, is retried until the open
 * succeeds. Throws for anything else (for example EACCES),
 * or after `LOCK_WAIT_MS`; the caller runs without the index.
 */
export function openDatabase(file: string): DatabaseSync {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  chmodSync(dirname(file), 0o700)
  touchPrivate(file)
  const lock = `${file}.lock`
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    let failure: unknown
    try {
      return prepare(file)
    } catch (error) {
      failure = error
    }
    const rebuilding = existsSync(lock)
    if (!rebuilding && (isBroken(failure) || failure instanceof LayoutMismatch)) {
      try {
        const rebuilt = rebuildUnderLock(file, lock)
        if (rebuilt) {
          return rebuilt
        }
      } catch (error) {
        // The rebuild itself hit a concurrent process (busy, I/O from its delete, or a Windows delete
        // refused while another process has the file open): open again.
        if (!isTransient(error) && !isOpenElsewhere(error)) {
          throw error
        }
        failure = error
      }
    } else if (!rebuilding && !isTransient(failure)) {
      throw failure
    }
    // Another process holds the rebuild lock or the write lock, or is mid-rebuild: open again once it lets go.
    if (Date.now() > deadline) {
      throw rebuilding ? new Error(`index rebuild is locked by another process (${lock})`) : failure
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
  }
}
