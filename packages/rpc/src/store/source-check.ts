import type { SourcePointer } from '@rivus/agent-kit/transcript'
import type { Trace, TraceEvent } from '@rivus/estela-schema'
import type { SessionFs } from '@rivus/estela-kernel'
import { readRange } from '@rivus/estela-kernel'
import { isPlainObject, isPrimitive } from 'es-toolkit/predicate'

/** Size and mtime of one source file when its trace was loaded. */
export interface FileStamp {
  size: number
  mtimeMs: number
}

/** One secondary file stamp expected for a composite snapshot (`null` means the file must remain absent). */
export interface ExpectedFileStamp {
  readonly path: string
  readonly stamp: FileStamp | null
}

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193
const SHORT = 128

function fnv(hash: number, text: string): number {
  let out = hash
  for (let index = 0; index < text.length; index++) {
    out ^= text.charCodeAt(index)
    out = Math.imul(out, FNV_PRIME) >>> 0
  }
  return out
}

/**
 * Cheap identity of a log record: its top-level short scalar fields (type,
 * uuid, timestamp, …), hashed. Enough to tell that the bytes at a source
 * pointer are no longer the record that was loaded, without keeping originals.
 */
export function fingerprint(original: unknown, complete = false): number {
  // SQLite updates can stay entirely in WAL; compare the whole stored JSON, including nested messages.
  if (complete) {
    return original === undefined ? 0 : fnv(FNV_OFFSET, JSON.stringify(original))
  }
  // A predicate, not a schema: this runs for every event at load. Originals come from `JSON.parse`: plain objects.
  if (!isPlainObject(original)) {
    return 0
  }
  let hash = FNV_OFFSET
  for (const key of Object.keys(original).toSorted()) {
    const value: unknown = original[key]
    if (!isPrimitive(value)) {
      continue
    }
    // Known-union narrowing: `isPrimitive` leaves string | number | boolean | bigint | symbol | null | undefined.
    if (
      typeof value === 'number'
      || typeof value === 'boolean'
      || (typeof value === 'string' && value.length <= SHORT)
    ) {
      hash = fnv(fnv(hash, key), `=${String(value)};`)
    }
  }
  return hash
}

/**
 * One fingerprint per event, in event order, taken while originals are still in memory. A SQLite row
 * and a compressed line are compared whole: their content lives in nested fields (a dsh `data`, an
 * OpenCode part), where a top-level scalar would miss a rewrite. A plain file line stays cheap.
 */
/** Whether a source's original is fingerprinted whole: a database row or a record inside a compressed file. */
function completeFingerprint(source: SourcePointer): boolean {
  return source.sqlite !== undefined || source.codec !== undefined
}

export function fingerprints(trace: Trace): Uint32Array {
  const out = new Uint32Array(trace.events.length)
  trace.events.forEach((event, index) => {
    out[index] = fingerprint(event.original, completeFingerprint(event.source))
  })
  return out
}

export async function stampFiles(trace: Trace, fs: SessionFs): Promise<Map<string, FileStamp>> {
  const stamps = new Map<string, FileStamp>()
  for (const file of new Set(trace.events.map(event => event.source.file))) {
    const info = await fs.stat(file, { followSymlinks: true })
    if (info) {
      stamps.set(file, { size: info.size, mtimeMs: info.mtimeMs })
    }
  }
  return stamps
}

const SQLITE_PATH_RE = /\.(?:db|sqlite|sqlite3)$/i

async function statOptional(fs: SessionFs, path: string): Promise<FileStamp | null> {
  const info = await fs.stat(path, { followSymlinks: true })
  return info ? { size: info.size, mtimeMs: info.mtimeMs } : null
}

/**
 * Stamps every file whose modification can change the loaded trace for `targetPath`: the primary
 * file (including canonical JSON and 0-event logs), every event source file, and SQLite `-wal`
 * sidecars (`null` when absent so WAL creation after pause is detected as stale).
 */
export async function stampWatchFiles(
  targetPath: string,
  trace: Trace,
  fs: SessionFs,
): Promise<Map<string, FileStamp | null>> {
  const paths = new Set<string>([targetPath])
  let hasSqlite = SQLITE_PATH_RE.test(targetPath)
  for (const event of trace.events) {
    paths.add(event.source.file)
    if (event.source.sqlite !== undefined) {
      hasSqlite = true
      paths.add(`${event.source.file}-wal`)
    }
  }
  if (hasSqlite) {
    paths.add(`${targetPath}-wal`)
  }
  const stamps = new Map<string, FileStamp | null>()
  for (const file of paths) {
    stamps.set(file, await statOptional(fs, file))
  }
  if (!hasSqlite) {
    const walPath = `${targetPath}-wal`
    const wal = await statOptional(fs, walPath)
    if (wal !== null) {
      stamps.set(walPath, wal)
    }
  }
  return stamps
}

/** True only when `path` exists and its current size and mtime still equal `expected`. */
async function stampMatches(fs: SessionFs, path: string, expected: FileStamp): Promise<boolean> {
  try {
    const info = await fs.stat(path, { followSymlinks: true })
    return info !== undefined && info.size === expected.size && info.mtimeMs === expected.mtimeMs
  } catch {
    return false
  }
}

/** True only when `path` matches `expected` (`null` requires the file to still be absent). */
async function optionalStampMatches(fs: SessionFs, path: string, expected: FileStamp | null): Promise<boolean> {
  try {
    const info = await fs.stat(path, { followSymlinks: true })
    if (expected === null) {
      return info === undefined
    }
    return info !== undefined && info.size === expected.size && info.mtimeMs === expected.mtimeMs
  } catch {
    return false
  }
}

/** True only when the primary file and every secondary expected file still match their recorded stamps. */
export async function stampsMatch(
  fs: SessionFs,
  primaryPath: string,
  expect: FileStamp,
  expectFiles?: readonly ExpectedFileStamp[],
): Promise<boolean> {
  if (!(await stampMatches(fs, primaryPath, expect))) {
    return false
  }
  if (expectFiles) {
    for (const extra of expectFiles) {
      if (!(await optionalStampMatches(fs, extra.path, extra.stamp))) {
        return false
      }
    }
  }
  return true
}

/** True only when every stamped watch input (primary, subagents, SQLite `-wal`) is unchanged on disk. */
export async function watchStampsMatch(fs: SessionFs, stamps: ReadonlyMap<string, FileStamp | null>): Promise<boolean> {
  for (const [file, expected] of stamps) {
    if (!(await optionalStampMatches(fs, file, expected))) {
      return false
    }
  }
  return true
}

export type OriginalResult = { original: unknown } | { unavailable: string }

/** Reads one source pointer through the platform, for compressed files and SQLite rows. Throws when it cannot. */
export type ReadOriginal = (source: SourcePointer) => Promise<unknown>

/** The record bytes at a source pointer, parsed. Throws when they are no longer one JSON value. */
async function recordAt(
  fs: SessionFs,
  source: SourcePointer,
  readOriginal: ReadOriginal | undefined,
): Promise<unknown> {
  if (readOriginal !== undefined) {
    return readOriginal(source)
  }
  const bytes = await readRange(fs, source.file, { start: source.offset, end: source.offset + source.length })
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown
}

/**
 * The reader's own reason, appended to an unavailable message. Only the platform reader's errors
 * get here: a raw `JSON.parse` message quotes file bytes, so that path keeps a fixed wording.
 */
function reasonOf(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? `: ${error.message}` : ''
}

/**
 * Read the original back from its source pointer. When the file is unchanged
 * since the load, the bytes are trusted. When it changed (a live session keeps
 * appending, which moves mtime), the record must still be there: the file must
 * reach the pointer and the bytes must parse to a record with the same
 * fingerprint. Otherwise the original is unavailable, with the reason.
 */
export async function checkedOriginal(
  fs: SessionFs,
  readOriginal: ReadOriginal | undefined,
  event: TraceEvent,
  stamp: FileStamp | undefined,
  expected: number,
): Promise<OriginalResult> {
  const source: SourcePointer = event.source
  if (readOriginal === undefined && (source.codec !== undefined || source.sqlite !== undefined)) {
    return { unavailable: `${source.file} needs a platform reader to resolve line ${source.line}` }
  }
  const now = await fs.stat(source.file, { followSymlinks: true })
  if (!now) {
    return { unavailable: `${source.file} no longer exists` }
  }
  const changed = source.sqlite !== undefined || !stamp || now.size < stamp.size || now.mtimeMs !== stamp.mtimeMs
  if (!changed) {
    try {
      const original = await recordAt(fs, source, readOriginal)
      // Catch a rewrite that landed between the `fs.stat` above and `recordAt`: re-stat only when the hash mismatches.
      if (
        fingerprint(original, completeFingerprint(source)) !== expected
        && !(await stampMatches(fs, source.file, stamp))
      ) {
        return {
          unavailable: `${source.file} changed since it was loaded; line ${source.line} holds a different record`,
        }
      }
      return { original }
    } catch (error) {
      const reason = readOriginal === undefined ? '' : reasonOf(error)
      return { unavailable: `${source.file} could not be read; line ${source.line} is unavailable${reason}` }
    }
  }
  const direct = source.codec === undefined && source.sqlite === undefined
  if (direct && now.size < source.offset + source.length) {
    return { unavailable: `${source.file} shrank since it was loaded; line ${source.line} is gone` }
  }
  let original: unknown
  try {
    original = await recordAt(fs, source, readOriginal)
  } catch (error) {
    // The resolver names what it could not find (a missing SQLite row, an undecodable frame).
    return {
      unavailable:
        readOriginal === undefined
          ? `${source.file} changed since it was loaded; line ${source.line} is no longer a JSON record`
          : `${source.file} changed since it was loaded; line ${source.line} could not be read${reasonOf(error)}`,
    }
  }
  if (fingerprint(original, completeFingerprint(source)) !== expected) {
    return { unavailable: `${source.file} changed since it was loaded; line ${source.line} holds a different record` }
  }
  return { original }
}
