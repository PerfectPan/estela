import type { SourcePointer } from "@rivus/agent-kit/transcript";
import type { SessionFs, Trace, TraceEvent } from "@rivus/estela-kernel";
import { FNV_OFFSET, fnv1a, readRange } from "@rivus/estela-kernel";
import { isPlainObject, isPrimitive } from "es-toolkit/predicate";

export type FileStamp = { size: number; mtimeMs: number };
export type ExpectedFileStamp =
  | { readonly path: string; readonly state: "present"; readonly stamp: FileStamp }
  | { readonly path: string; readonly state: "absent" };
export type ExpectedSnapshot = { readonly primary: FileStamp; readonly files?: readonly ExpectedFileStamp[] };
export type OriginalResult = { status: "available"; original: unknown } | { status: "unavailable"; reason: string };
export type ReadOriginal = (source: SourcePointer) => Promise<unknown>;

const SHORT = 128;
const SQLITE_PATH_RE = /\.(?:db|sqlite|sqlite3)$/i;
const isComplete = (s: SourcePointer): boolean => s.sqlite !== undefined || s.codec !== undefined;

export function fingerprint(original: unknown, complete = false): number {
  if (complete) {
    return original === undefined ? 0 : fnv1a(JSON.stringify(original), FNV_OFFSET);
  }
  if (!isPlainObject(original)) {
    return 0;
  }
  return Object.keys(original)
    .toSorted()
    .reduce((hash, key) => {
      const v: unknown = original[key];
      // Known-union narrowing: isPrimitive leaves string | number | boolean | bigint | symbol | null | undefined.
      const ok =
        isPrimitive(v) &&
        (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= SHORT));
      return ok ? fnv1a(`=${String(v)};`, fnv1a(key, hash)) : hash;
    }, FNV_OFFSET);
}

export const fingerprints = (trace: Trace): Uint32Array =>
  Uint32Array.from(trace.events, (e) => fingerprint(e.original, isComplete(e.source)));

const statOptional = async (fs: SessionFs, path: string): Promise<FileStamp | null> => {
  const info = await fs.stat(path, { followSymlinks: true });
  return info ? { size: info.size, mtimeMs: info.mtimeMs } : null;
};

export async function stampFiles(trace: Trace, fs: SessionFs): Promise<Map<string, FileStamp>> {
  const rows = await Promise.all(
    [...new Set(trace.events.map((e) => e.source.file))].map(async (f) => [f, await statOptional(fs, f)] as const)
  );
  return new Map(rows.flatMap(([f, info]) => (info ? [[f, info] as const] : [])));
}

export async function stampWatchFiles(
  targetPath: string,
  trace: Trace,
  fs: SessionFs
): Promise<Map<string, FileStamp | null>> {
  const sqliteFiles = trace.events.filter((e) => e.source.sqlite !== undefined).map((e) => e.source.file);
  const hasSqlite = SQLITE_PATH_RE.test(targetPath) || sqliteFiles.length > 0;
  const paths = new Set([
    targetPath,
    ...trace.events.map((e) => e.source.file),
    ...sqliteFiles.map((f) => `${f}-wal`),
    ...(hasSqlite ? [`${targetPath}-wal`] : [])
  ]);
  const stamps = new Map(await Promise.all([...paths].map(async (f) => [f, await statOptional(fs, f)] as const)));
  const wal = hasSqlite ? null : await statOptional(fs, `${targetPath}-wal`);
  if (wal !== null) {
    stamps.set(`${targetPath}-wal`, wal);
  }
  return stamps;
}

async function optionalStampMatches(fs: SessionFs, path: string, expected: FileStamp | null): Promise<boolean> {
  try {
    const info = await fs.stat(path, { followSymlinks: true });
    return expected === null
      ? info === undefined
      : info !== undefined && info.size === expected.size && info.mtimeMs === expected.mtimeMs;
  } catch {
    return false;
  }
}

export async function watchStampsMatch(fs: SessionFs, stamps: Iterable<[string, FileStamp | null]>): Promise<boolean> {
  for (const [file, expected] of stamps) {
    if (!(await optionalStampMatches(fs, file, expected))) {
      return false;
    }
  }
  return true;
}

export const stampsMatch = (fs: SessionFs, primaryPath: string, expect: ExpectedSnapshot): Promise<boolean> =>
  watchStampsMatch(fs, [
    [primaryPath, expect.primary],
    ...(expect.files ?? []).map((e): [string, FileStamp | null] => [e.path, e.state === "present" ? e.stamp : null])
  ]);

const recordAt = async (fs: SessionFs, s: SourcePointer, readOriginal?: ReadOriginal): Promise<unknown> =>
  readOriginal !== undefined
    ? readOriginal(s)
    : (JSON.parse(
        new TextDecoder().decode(await readRange(fs, s.file, { start: s.offset, end: s.offset + s.length }))
      ) as unknown);

const reasonOf = (e: unknown): string => (e instanceof Error && e.message ? `: ${e.message}` : "");

export async function checkedOriginal(
  fs: SessionFs,
  readOriginal: ReadOriginal | undefined,
  event: TraceEvent,
  stamp: FileStamp | undefined,
  expected: number
): Promise<OriginalResult> {
  const unavail = (reason: string): OriginalResult => ({ status: "unavailable", reason });
  const { source: s } = event;
  const complete = isComplete(s);
  if (readOriginal === undefined && complete) {
    return unavail(`${s.file} needs a platform reader to resolve line ${s.line}`);
  }
  const now = await fs.stat(s.file, { followSymlinks: true });
  if (!now) {
    return unavail(`${s.file} no longer exists`);
  }
  const changed = s.sqlite !== undefined || !stamp || now.size < stamp.size || now.mtimeMs !== stamp.mtimeMs;
  if (changed && !complete && now.size < s.offset + s.length) {
    return unavail(`${s.file} shrank since it was loaded; line ${s.line} is gone`);
  }
  try {
    const original = await recordAt(fs, s, readOriginal);
    return fingerprint(original, complete) !== expected && (changed || !(await optionalStampMatches(fs, s.file, stamp)))
      ? unavail(`${s.file} changed since it was loaded; line ${s.line} holds a different record`)
      : { status: "available", original };
  } catch (error) {
    return unavail(
      !changed
        ? `${s.file} could not be read; line ${s.line} is unavailable${readOriginal === undefined ? "" : reasonOf(error)}`
        : readOriginal === undefined
          ? `${s.file} changed since it was loaded; line ${s.line} is no longer a JSON record`
          : `${s.file} changed since it was loaded; line ${s.line} could not be read${reasonOf(error)}`
    );
  }
}
