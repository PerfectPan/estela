import type { Trace } from '@rivus/estela-schema'
import type { FileHandle } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import * as z from 'zod/mini'
import { snapshotPricing, toAtif, toOtlp } from '@rivus/estela-kernel'
import { redactText } from '@rivus/agent-kit/redact'
import { homeDir } from '@rivus/estela-runtime-node'
import { homeRedaction, type HomeRedaction } from '@rivus/estela-server'
import { writeJson } from './write-json.ts'

export type ExportFormat = 'atif' | 'otlp'

const MAX_DEFAULT_ATTEMPTS = 10_000
const MAX_TEMP_ATTEMPTS = 16
const LINK_UNSUPPORTED = new Set(['EPERM', 'EXDEV', 'ENOTSUP', 'ENOSYS', 'EOPNOTSUPP', 'EINVAL'])
const errnoSchema = z.object({ code: z.string() })

/** Error raised when an export output path is unsafe or already blocked (e.g., a symlink or directory). */
export class ExportPathError extends Error {
  readonly path: string

  constructor(path: string, message: string) {
    super(message)
    this.name = 'ExportPathError'
    this.path = path
  }
}

function errorCode(error: unknown): string | undefined {
  const parsed = errnoSchema.safeParse(error)
  return parsed.success ? parsed.data.code : undefined
}

function defaultExportCandidate(sessionId: string, format: ExportFormat, attempt: number): string {
  const short = sessionId.replaceAll(/[^\w-]/g, '').slice(0, 8) || 'session'
  const suffix = attempt === 1 ? '' : `-${attempt}`
  return resolve(process.cwd(), `estela-${short}${suffix}.${format}.json`)
}

/**
 * The projection of one export command: ATIF v1.8 or OTLP/JSON.
 * @internal
 */
export function exportOf(trace: Trace, format: ExportFormat): unknown {
  return format === 'atif' ? toAtif(trace, { pricing: snapshotPricing() }) : toOtlp(trace)
}

/**
 * `estela-<session id prefix>.atif.json` / `.otlp.json` in the working directory.
 * @internal
 */
export function defaultExportPath(sessionId: string, format: ExportFormat): string {
  return defaultExportCandidate(sessionId, format, 1)
}

/** Whether `path` names an entry, a dangling symbolic link included. */
async function entryExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return false
    }
    throw error
  }
}

/** Writes one export to the handle it is given. */
type ExportWriter = (handle: FileHandle) => Promise<void>

/**
 * Optional hooks for testing cleanup failure paths without changing directory permissions.
 * @internal
 */
export interface ExportWriteOptions {
  removeFile?: (path: string) => Promise<void>
}

const defaultRemoveFile = (path: string): Promise<void> => rm(path, { force: true })

/** `step` awaited, a failure of it left unreported: best-effort cleanup must not hide the primary error. */
async function quietly(step: Promise<unknown>): Promise<void> {
  await step.catch(() => undefined)
}

/**
 * Opens a private sibling staging file in `dir`, runs `write` on it, closes the handle, and returns the staging path.
 * On any write or close error, closes the handle if still open, removes the staging file best-effort, and rethrows
 * the primary error without ever touching the destination path.
 */
async function stageExportFile(
  dir: string,
  write: ExportWriter,
  removeFile: (path: string) => Promise<void>,
): Promise<string> {
  let tempPath: string | undefined
  let handle: FileHandle | undefined
  for (let attempt = 0; attempt < MAX_TEMP_ATTEMPTS; attempt += 1) {
    const candidate = join(dir, `.estela-export-${randomBytes(8).toString('hex')}.tmp`)
    try {
      handle = await open(candidate, 'wx')
      tempPath = candidate
      break
    } catch (error) {
      if (errorCode(error) === 'EEXIST') {
        continue
      }
      throw error
    }
  }
  if (handle === undefined || tempPath === undefined) {
    throw new Error(`Could not create a temporary export file in ${dir}`)
  }
  let closed = false
  try {
    await write(handle)
    closed = true
    await handle.close()
    return tempPath
  } catch (error) {
    if (!closed) {
      await quietly(handle.close())
    }
    await quietly(removeFile(tempPath))
    throw error
  }
}

/** Publishes the closed staging file at `candidate` without overwriting an existing entry. */
async function publishUnique(tempPath: string, candidate: string): Promise<'published' | 'exists'> {
  try {
    await link(tempPath, candidate)
    return 'published'
  } catch (error) {
    const code = errorCode(error)
    if (code === 'EEXIST') {
      return 'exists'
    }
    if (code !== undefined && LINK_UNSUPPORTED.has(code)) {
      try {
        await copyFile(tempPath, candidate, constants.COPYFILE_EXCL)
        return 'published'
      } catch (copyError) {
        if (errorCode(copyError) === 'EEXIST') {
          return 'exists'
        }
        throw copyError
      }
    }
    throw error
  }
}

/** Refuses any existing `--out` entry that is not a regular file (symbolic links, directories, FIFOs, sockets, devices). */
async function assertExplicitTarget(path: string, home: string): Promise<void> {
  try {
    const stats = await lstat(path)
    if (stats.isSymbolicLink()) {
      throw new ExportPathError(path, `Refusing to write export through symbolic link: ${redactText(path, { home })}`)
    }
    if (stats.isDirectory()) {
      throw new ExportPathError(path, `Export path is a directory: ${redactText(path, { home })}`)
    }
    if (!stats.isFile()) {
      throw new ExportPathError(path, `Export path is not a regular file: ${redactText(path, { home })}`)
    }
  } catch (error) {
    if (error instanceof ExportPathError) {
      throw error
    }
    if (errorCode(error) !== 'ENOENT') {
      throw error
    }
  }
}

/**
 * Stages the export into a private temporary file in the working directory, then publishes it to the default export
 * name or the first `-2`, `-3`, … candidate that no entry holds. On failure, no default export file is created and
 * the staging file is removed best-effort.
 * @internal
 */
export async function writeDefaultUnique(
  sessionId: string,
  format: ExportFormat,
  home: string,
  write: ExportWriter,
  options: ExportWriteOptions = {},
): Promise<string> {
  const removeFile = options.removeFile ?? defaultRemoveFile
  const firstPath = defaultExportPath(sessionId, format)
  const dir = dirname(firstPath)
  await mkdir(dir, { recursive: true })
  const tempPath = await stageExportFile(dir, write, removeFile)
  try {
    for (let attempt = 1; attempt <= MAX_DEFAULT_ATTEMPTS; attempt += 1) {
      const candidate = defaultExportCandidate(sessionId, format, attempt)
      // Windows' exclusive-create calls can follow a dangling symbolic link; skip any existing
      // entry, links included, before publishing the staged file to `candidate`.
      if (await entryExists(candidate)) {
        continue
      }
      if ((await publishUnique(tempPath, candidate)) === 'published') {
        await quietly(removeFile(tempPath))
        return candidate
      }
    }
    throw new ExportPathError(firstPath, `No unused export filename available near ${redactText(firstPath, { home })}`)
  } catch (error) {
    await quietly(removeFile(tempPath))
    throw error
  }
}

/**
 * Stages the export into a private sibling temporary file, then replaces the path `--out` named once the write and
 * close succeed. Refuses symbolic links, directories, and other non-regular files; on failure, any existing file at
 * `path` stays intact and the staging file is removed best-effort.
 * @internal
 */
export async function writeExplicitTarget(
  path: string,
  home: string,
  write: ExportWriter,
  options: ExportWriteOptions = {},
): Promise<void> {
  const removeFile = options.removeFile ?? defaultRemoveFile
  const dir = dirname(path)
  await mkdir(dir, { recursive: true })
  await assertExplicitTarget(path, home)
  const tempPath = await stageExportFile(dir, write, removeFile)
  try {
    await assertExplicitTarget(path, home)
    await rename(tempPath, path)
  } catch (error) {
    await quietly(removeFile(tempPath))
    const code = errorCode(error)
    if (code === 'EISDIR' || code === 'ENOTDIR') {
      throw new ExportPathError(path, `Export path is a directory: ${redactText(path, { home })}`)
    }
    throw error
  }
}

/**
 * How one projection reaches its file. OTLP is redacted and serialized as it is written, piece by piece: its
 * document grows to several times the session, past what one string can hold. ATIF is one string, made before the
 * file is opened.
 */
function writerOf(value: unknown, format: ExportFormat, redaction: HomeRedaction | undefined): ExportWriter {
  if (format === 'otlp') {
    return async handle => {
      await writeJson(handle, value, { redaction })
      await handle.writeFile('\n', 'utf8')
    }
  }
  const payload = `${JSON.stringify(redaction === undefined ? value : redaction.value(value), null, 2)}\n`
  return handle => handle.writeFile(payload, 'utf8')
}

/**
 * Serializes the export (two-space JSON) and writes it, creating the directory when
 * `--out` names one that does not exist yet. `redacts` is the CLI's reading of
 * `ESTELA_REDACT`; the returned path always shows `~` for home.
 */
export async function writeExport(
  trace: Trace,
  format: ExportFormat,
  outFile: string | undefined,
  redacts: boolean,
): Promise<string> {
  const home = homeDir()
  const value = exportOf(trace, format)
  // The server's redaction: it keeps every value of object keys that redact to the same text, as in a tool call's arguments.
  const redaction = redacts ? homeRedaction(home) : undefined
  const write = writerOf(value, format, redaction)
  if (outFile === undefined) {
    const written = await writeDefaultUnique(trace.session.id, format, home, write)
    return redactText(written, { home })
  }
  const path = resolve(outFile)
  await writeExplicitTarget(path, home, write)
  return redactText(path, { home })
}
