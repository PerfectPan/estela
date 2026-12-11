import { dirname, join } from 'node:path'
import type { ExpectedFileStamp, FileStamp, ResolvedSession } from '@rivus/estela-rpc/trace-store'
import { traceIdOf, type EstelaCore } from '@rivus/estela-server/core'
import * as z from 'zod/mini'
import type { ChannelErrorCode } from '../contract/channel.ts'
import type { HostSessionPersistence, RpcFailureResult } from './rpc.ts'
import type { HostTraceStore } from './worker-protocol.ts'

/** Maximum number of recently issued trace ids retained by the host (exceeds TraceStore's 3-slot cache). */
const MAX_ISSUED_IDS = 16

export const FIXED_FAILURE_MESSAGE = 'the session could not be read'
export const STALE_MESSAGE = 'the session log changed since it was opened'

const formatUnsupportedErrorSchema = z.object({
  name: z.literal('SessionFormatUnsupportedError'),
  message: z.string(),
  location: z.optional(z.object({ path: z.string() })),
})

export interface IssuedSession extends ResolvedSession {
  readonly expect: FileStamp
  /** Host dsh session id that produced this trace id, used to associate discovered subagent files. */
  readonly sessionId?: string
}

type OpenSessionOutcome =
  | { readonly ok: true; readonly traceId: string }
  | { readonly ok: false; readonly result: RpcFailureResult }

type ReadySessionOutcome =
  | { readonly ok: true; readonly session: IssuedSession }
  | { readonly ok: false; readonly result: RpcFailureResult }

type StatOutcome =
  | { readonly kind: 'ok'; readonly stamp: FileStamp }
  | { readonly kind: 'missing' }
  | { readonly kind: 'error' }

interface SessionRegistryDeps {
  readonly persistence: HostSessionPersistence
  readonly fs: EstelaCore['platform']['fs']
  readonly store: Pick<HostTraceStore, 'cachedKeys' | 'isCached'>
  readonly redact: EstelaCore['redact']
}

export interface SessionRegistry {
  open: (sessionId: string, signal?: AbortSignal) => Promise<OpenSessionOutcome>
  checkReady: (traceId: string) => Promise<ReadySessionOutcome>
  /**
   * Called when `store.event` returns `originalUnavailable`: invalidates `traceId` with
   * `estela/stale` if the source file changed or no longer exists, and preserves the unavailable
   * result when the file is still unchanged at the same stamp.
   */
  checkUnavailableEvent: (traceId: string, session: IssuedSession) => Promise<RpcFailureResult | undefined>
  invalidate: (traceId: string) => void
  /**
   * Records any extra source files (subagent logs) and unavailable child lane ids observed while
   * reading `session` so later `session/open` calls fold them into its stamp and discover newly created child logs.
   */
  rememberSourceFiles: (
    session: IssuedSession,
    files: readonly string[] | undefined,
    unavailableLanes?: readonly string[],
  ) => void
  resolve: (traceId: string) => ResolvedSession | undefined
  /** Keeps an in-flight load resolvable if concurrent opens push its id past the 16-id window. */
  pin: (traceId: string, session: IssuedSession) => () => void
  /** Clears issued and pinned entries and prevents in-flight opens from re-populating the registry. */
  close: () => void
}

function refusal(code: ChannelErrorCode, message: string): RpcFailureResult {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * Formats dsh's `SessionFormatUnsupportedError` into the kit's `agent: <path>:1: unknown format
 * generation: <reason>` shape with both path and reason passed through `redact`.
 */
function formatUnsupportedMessage(
  error: z.output<typeof formatUnsupportedErrorSchema>,
  redact: EstelaCore['redact'],
): string {
  const rawLogMatch = / \(raw log: (.+)\)$/.exec(error.message)
  const rawPath = error.location?.path || rawLogMatch?.[1] || 'session'
  const suffix = ` (raw log: ${rawPath})`
  const stripped = error.message.endsWith(suffix) ? error.message.slice(0, -suffix.length) : error.message
  const reason = stripped.trim() || error.message.trim() || 'unsupported session format'
  return `dsh: ${redact(rawPath)}:1: unknown format generation: ${redact(reason)}`
}

async function statFile(fs: EstelaCore['platform']['fs'], path: string): Promise<StatOutcome> {
  try {
    const info = await fs.stat(path, { followSymlinks: true })
    if (!info) {
      return { kind: 'missing' }
    }
    return { kind: 'ok', stamp: { size: info.size, mtimeMs: info.mtimeMs } }
  } catch {
    return { kind: 'error' }
  }
}

const SAFE_CHILD_ID_RE = /^[^/\\\0]+$/

function isSafeChildId(segment: string): boolean {
  return segment !== '.' && segment !== '..' && SAFE_CHILD_ID_RE.test(segment)
}

const DSH_LOG_RE = /\.jsonl(?:\.zstd?)?$/i

/**
 * Maps dsh session ids to opaque trace ids keyed by log path, size, and mtime, keeps the 16 most
 * recently issued ids, and attaches each id's expected stamps (main + subagents) for TraceStore's cache invariant.
 */
function isStaleStat(current: Exclude<StatOutcome, { readonly kind: 'error' }>, expect: FileStamp): boolean {
  return current.kind === 'missing' || current.stamp.size !== expect.size || current.stamp.mtimeMs !== expect.mtimeMs
}

async function checkAllStamps(
  fs: EstelaCore['platform']['fs'],
  entry: IssuedSession,
): Promise<'ok' | 'stale' | 'error'> {
  const main = await statFile(fs, entry.target.path)
  if (main.kind === 'error') {
    return 'error'
  }
  if (isStaleStat(main, entry.expect)) {
    return 'stale'
  }
  for (const extra of entry.expectFiles ?? []) {
    const sub = await statFile(fs, extra.path)
    if (sub.kind === 'error') {
      return 'error'
    }
    if (extra.stamp === null) {
      if (sub.kind !== 'missing') {
        return 'stale'
      }
    } else if (isStaleStat(sub, extra.stamp)) {
      return 'stale'
    }
  }
  return 'ok'
}

async function resolveChildLogPath(
  persistence: HostSessionPersistence,
  fs: EstelaCore['platform']['fs'],
  mainPath: string,
  childId: string,
): Promise<string | undefined> {
  if (!isSafeChildId(childId)) {
    return undefined
  }
  try {
    const snap = await persistence.stat(childId)
    if (snap?.location?.path) {
      return snap.location.path
    }
  } catch {
    // Fall through to sibling directory probe when host persistence does not index the child session.
  }
  const projectDir = dirname(dirname(mainPath))
  const childDir = join(projectDir, childId)
  try {
    const entries = await fs.list(childDir)
    const logs = entries
      .filter(entry => entry.kind === 'file' && DSH_LOG_RE.test(entry.name))
      .map(entry => entry.name)
      .toSorted()
    const latest = logs.at(-1)
    return latest ? join(childDir, latest) : undefined
  } catch {
    return undefined
  }
}

function capMap<K, V>(map: Map<K, V>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest === undefined) {
      break
    }
    map.delete(oldest)
  }
}

export function createSessionRegistry(deps: SessionRegistryDeps): SessionRegistry {
  let closed = false
  const issued = new Map<string, IssuedSession>()
  const pinned = new Map<string, { session: IssuedSession; count: number }>()
  const knownSubagents = new Map<string, readonly string[]>()
  const knownUnavailable = new Map<string, readonly string[]>()

  function isClosed(): boolean {
    return closed
  }

  async function compositeStamp(
    sessionId: string,
    mainPath: string,
    mainStamp: FileStamp,
  ): Promise<{ readonly stamp: string; readonly expectFiles: ExpectedFileStamp[] }> {
    const extras = new Set<string>(knownSubagents.get(sessionId) ?? [])
    const unavailable = knownUnavailable.get(sessionId) ?? []
    const stillMissing: string[] = []
    for (const childId of unavailable) {
      const childPath = await resolveChildLogPath(deps.persistence, deps.fs, mainPath, childId)
      if (childPath && childPath !== mainPath) {
        extras.add(childPath)
      } else {
        stillMissing.push(childId)
      }
    }
    extras.delete(mainPath)
    if (extras.size === 0 && stillMissing.length === 0) {
      return { stamp: `${mainStamp.size}:${mainStamp.mtimeMs}`, expectFiles: [] }
    }
    const parts = [`${mainStamp.size}:${mainStamp.mtimeMs}`]
    const expectFiles: ExpectedFileStamp[] = []
    for (const file of [...extras].toSorted()) {
      const sub = await statFile(deps.fs, file)
      if (sub.kind === 'ok') {
        parts.push(`${file}:${sub.stamp.size}:${sub.stamp.mtimeMs}`)
        expectFiles.push({ path: file, stamp: sub.stamp })
      } else if (sub.kind === 'missing') {
        parts.push(`${file}:missing`)
        expectFiles.push({ path: file, stamp: null })
      } else {
        parts.push(`${file}:error`)
      }
    }
    for (const childId of stillMissing.toSorted()) {
      parts.push(`missing:${childId}`)
    }
    return { stamp: parts.join('|'), expectFiles }
  }

  function remember(traceId: string, entry: IssuedSession): void {
    if (closed) {
      return
    }
    issued.delete(traceId)
    issued.set(traceId, entry)
    while (issued.size > MAX_ISSUED_IDS) {
      const oldest = issued.keys().next().value
      if (oldest === undefined) {
        break
      }
      issued.delete(oldest)
    }
  }

  return {
    async open(sessionId, signal) {
      if (isClosed()) {
        return { ok: false, result: refusal('estela/closed', 'the plugin is closed') }
      }
      let snapshot
      try {
        snapshot = await deps.persistence.stat(sessionId, signal ? { signal } : undefined)
      } catch (error) {
        if (isClosed()) {
          return { ok: false, result: refusal('estela/closed', 'the plugin is closed') }
        }
        const unsupported = z.safeParse(formatUnsupportedErrorSchema, error)
        if (unsupported.success) {
          return {
            ok: false,
            result: refusal('estela/failed', formatUnsupportedMessage(unsupported.data, deps.redact)),
          }
        }
        return { ok: false, result: refusal('estela/failed', FIXED_FAILURE_MESSAGE) }
      }

      if (isClosed()) {
        return { ok: false, result: refusal('estela/closed', 'the plugin is closed') }
      }
      if (!snapshot) {
        return { ok: false, result: refusal('estela/unknown-session', 'unknown session') }
      }
      const path = snapshot.location?.path
      if (!path) {
        return { ok: false, result: refusal('estela/no-log', 'this session has no log on disk yet') }
      }

      const info = await statFile(deps.fs, path)
      if (isClosed()) {
        return { ok: false, result: refusal('estela/closed', 'the plugin is closed') }
      }
      if (info.kind !== 'ok') {
        return { ok: false, result: refusal('estela/failed', FIXED_FAILURE_MESSAGE) }
      }
      if (signal?.aborted) {
        return { ok: false, result: refusal('estela/failed', FIXED_FAILURE_MESSAGE) }
      }

      const composite = await compositeStamp(sessionId, path, info.stamp)
      if (isClosed()) {
        return { ok: false, result: refusal('estela/closed', 'the plugin is closed') }
      }
      if (signal?.aborted) {
        return { ok: false, result: refusal('estela/failed', FIXED_FAILURE_MESSAGE) }
      }

      const traceId = traceIdOf({ agent: 'dsh', path, sessionId: composite.stamp })
      remember(traceId, {
        key: traceId,
        target: { path },
        expect: info.stamp,
        ...(composite.expectFiles.length > 0 ? { expectFiles: composite.expectFiles } : {}),
        sessionId,
      })
      return { ok: true, traceId }
    },

    async checkReady(traceId) {
      const entry = issued.get(traceId)
      if (!entry) {
        return { ok: false, result: refusal('estela/unknown-trace', 'unknown trace') }
      }
      if (deps.store.cachedKeys().includes(entry.key)) {
        return { ok: true, session: entry }
      }
      const status = await checkAllStamps(deps.fs, entry)
      if (status === 'error') {
        return { ok: false, result: refusal('estela/failed', FIXED_FAILURE_MESSAGE) }
      }
      if (status === 'stale') {
        if (deps.store.isCached && (await deps.store.isCached(entry.key))) {
          if (isClosed()) {
            return { ok: false, result: refusal('estela/closed', 'the plugin is closed') }
          }
          return { ok: true, session: entry }
        }
        if (isClosed()) {
          return { ok: false, result: refusal('estela/closed', 'the plugin is closed') }
        }
        issued.delete(traceId)
        return { ok: false, result: refusal('estela/stale', STALE_MESSAGE) }
      }
      return { ok: true, session: entry }
    },

    async checkUnavailableEvent(traceId, session) {
      const status = await checkAllStamps(deps.fs, session)
      if (status === 'stale') {
        issued.delete(traceId)
        return refusal('estela/stale', STALE_MESSAGE)
      }
      return undefined
    },

    invalidate(traceId) {
      issued.delete(traceId)
    },

    rememberSourceFiles(session, files, unavailableLanes) {
      if (closed || !session.sessionId) {
        return
      }
      if (files) {
        const extras = [...new Set(files.filter(file => file !== session.target.path))].toSorted()
        knownSubagents.delete(session.sessionId)
        if (extras.length > 0) {
          knownSubagents.set(session.sessionId, extras)
          capMap(knownSubagents, MAX_ISSUED_IDS)
        }
      }
      if (unavailableLanes) {
        const safe = [...new Set(unavailableLanes.filter(isSafeChildId))].toSorted()
        knownUnavailable.delete(session.sessionId)
        if (safe.length > 0) {
          knownUnavailable.set(session.sessionId, safe)
          capMap(knownUnavailable, MAX_ISSUED_IDS)
        }
      }
    },

    resolve(traceId) {
      return issued.get(traceId) ?? pinned.get(traceId)?.session
    },

    pin(traceId, session) {
      if (closed) {
        return () => {}
      }
      const existing = pinned.get(traceId)
      if (existing) {
        existing.count += 1
      } else {
        pinned.set(traceId, { session, count: 1 })
      }
      let released = false
      return () => {
        if (released) {
          return
        }
        released = true
        const current = pinned.get(traceId)
        if (!current) {
          return
        }
        current.count -= 1
        if (current.count <= 0) {
          pinned.delete(traceId)
        }
      }
    },

    close() {
      closed = true
      issued.clear()
      pinned.clear()
      knownSubagents.clear()
      knownUnavailable.clear()
    },
  }
}
