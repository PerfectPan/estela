import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { lstat, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createNodePlatform } from '@rivus/agent-kit/node'
import type { Trace } from '@rivus/estela-schema'
import { homeDir } from '@rivus/estela-runtime-node'
import { homeRedaction, loadSession } from '@rivus/estela-server'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  ExportPathError,
  defaultExportPath,
  exportOf,
  writeDefaultUnique,
  writeExplicitTarget,
  writeExport,
  type ExportFormat,
} from './write-export.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '../../../..')
const fixture = (agent: string, relative: string): string =>
  join(repo, 'fixtures/sessions', agent, 'conformance', relative)
const platform = createNodePlatform()

/**
 * Every registered agent's conformance fixture sessions, independent of ATIF eligibility (includes compressed dsh,
 * SQLite stores, and sessions whose ATIF projection is empty).
 */
const OTLP_FIXTURES: readonly (readonly [agent: string, relative: string, sessionId?: string])[] = [
  ['claude-code', 'plain/session.jsonl'],
  ['claude-code', 'compaction/session.jsonl'],
  ['claude-code', 'subagent/session.jsonl'],
  ['claude-code', 'unknown-type/session.jsonl'],
  ['claude-code', 'regroup/session.jsonl'],
  ['claude-code', 'prompt-snapshot/session.jsonl'],
  ['claude-code', 'host-context/session.jsonl'],
  ['codex', 'rollout-plain.jsonl'],
  ['codex', 'rollout-token-count.jsonl'],
  ['codex', 'rollout-compaction.jsonl'],
  ['codex', 'rollout-subagent.jsonl'],
  ['codex', 'rollout-unknown.jsonl'],
  ['codex', 'rollout-features.jsonl'],
  ['copilot', 'session-state/sess-1/events.jsonl'],
  ['grok', 'plain/updates.jsonl'],
  ['grok', 'compaction/updates.jsonl'],
  ['grok', 'subagent/updates.jsonl'],
  ['grok', 'unknown-type/updates.jsonl'],
  ['pi', 'plain/session.jsonl'],
  ['pi', 'compaction/session.jsonl'],
  ['pi', 'prompt/session.jsonl'],
  ['pi', 'unknown-type/session.jsonl'],
  ['gemini-cli', 'plain/chats/session-1.jsonl'],
  ['gemini-cli', 'compaction/chats/session-1.jsonl'],
  ['gemini-cli', 'message-update/chats/session-1.jsonl'],
  ['gemini-cli', 'unknown-type/chats/session-1.jsonl'],
  ['dsh', 'plain/session.v4.jsonl'],
  ['dsh', 'plain/session.v4.jsonl.zstd'],
  ['dsh', 'timed/session.v4.jsonl'],
  ['dsh', 'parent/session.v4.jsonl'],
  ['dsh', 'hooks/session.v4.jsonl'],
  ['dsh', 'compaction/session.v4.jsonl'],
  ['dsh', 'unknown-type/session.v4.jsonl'],
  ['opencode', 'opencode.db', 'ses_smoke'],
  ['opencode', 'opencode.db', 'ses_features'],
  ['opencode', 'opencode.db', 'ses_plain'],
  ['opencode', 'opencode.db', 'ses_unknown'],
  ['qoder', 'projects/-u-me-work/s-1.jsonl'],
  ['qoder', 'projects/-u-me-work/s-hooks.jsonl'],
  ['kimi', 'sessions/wd_demo_111111111111/session_demo-1/agents/main/wire.jsonl'],
  ['kimi', 'sessions/wd_demo_111111111111/session_demo-2/agents/main/wire.jsonl'],
  ['kimi', 'sessions/wd_demo_111111111111/session_demo-3/agents/main/wire.jsonl'],
  ['agy', 'antigravity-cli/brain/conv-1/.system_generated/logs/transcript_full.jsonl'],
  ['zcode', 'cli/db/db.sqlite', 'ses_fork'],
  ['zcode', 'cli/db/db.sqlite', 'ses_features'],
  ['zcode', 'cli/db/db.sqlite', 'ses_plain'],
  ['zcode', 'cli/db/db.sqlite', 'ses_unknown'],
  ['zcode', 'cli/db/db.sqlite', 'ses_order'],
  ['zcode', 'cli/db/db.sqlite', 'ses_snapshot'],
  ['dim', 'dimcode.sqlite', 's1'],
  ['auggie', 'sessions-v2/--work-project--/session-1.jsonl', 'session-1'],
  ['cline', 'data/sessions/demo/demo.messages.json', 'demo'],
  ['goose', 'sessions/sessions.db', 's1'],
  ['goose', 'sessions/sessions.db', 'fork'],
  ['kilo', 'kilo.db', 's1'],
  ['qwen-code', 'projects/demo/chats/sess-1.jsonl', 'sess-1'],
]

/** The one-shot text of an export: the projection, redacted as a server does when `redacts`, then one `JSON.stringify`. */
function oneShotText(trace: Trace, format: ExportFormat, redacts: boolean): string {
  const value = exportOf(trace, format)
  return `${JSON.stringify(redacts ? homeRedaction(homeDir()).value(value) : value, null, 2)}\n`
}

/** Where two byte sequences first differ: `-1` when they are the same, else the offset, the length if one is a prefix. */
function firstDifference(left: Buffer, right: Buffer): number {
  const limit = Math.min(left.length, right.length)
  for (let index = 0; index < limit; index += 1) {
    if (left[index] !== right[index]) {
      return index
    }
  }
  return left.length === right.length ? -1 : limit
}

/** Every session the OTLP file must match byte for byte: every registered agent's conformance fixtures and the demo trace. */
async function otlpSources(): Promise<[string, Trace][]> {
  const sources: [string, Trace][] = []
  for (const [agent, relative, sessionId] of OTLP_FIXTURES) {
    const trace = await loadSession(
      { agent, path: fixture(agent, relative), ...(sessionId ? { sessionId } : {}) },
      { platform },
    )
    const label = sessionId ? `${agent}/${relative}#${sessionId}` : `${agent}/${relative}`
    sources.push([label, trace])
  }
  sources.push(['demo', JSON.parse(await readFile(join(repo, 'fixtures/demo.trace.json'), 'utf8')) as Trace])
  return sources
}

/** `text`, unless it is longer than `limit`: then the error V8 gives for a string past its own limit. */
function withinLimit(text: string, limit: number): string {
  if (text.length > limit) {
    throw new RangeError('Invalid string length')
  }
  return text
}

/** Any leftover private staging files inside `dir`. */
function tempFilesIn(dir: string): string[] {
  return readdirSync(dir).filter(name => name.startsWith('.estela-export-'))
}

describe('OTLP export file', () => {
  it('covers every fixture agent directory under fixtures/sessions', () => {
    const fixtureAgents = readdirSync(join(repo, 'fixtures/sessions'))
      .filter(name => !name.startsWith('.'))
      .toSorted()
    const testedAgents = [...new Set(OTLP_FIXTURES.map(([agent]) => agent))].toSorted()
    expect(testedAgents).toEqual(fixtureAgents)
  })

  for (const redacts of [true, false]) {
    it(`is byte for byte the one-shot text, ${redacts ? 'redacted' : 'as recorded'}, through --out`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'at-otlp-bytes-'))
      try {
        for (const [name, trace] of await otlpSources()) {
          const out = join(dir, 'out.otlp.json')
          await writeExport(trace, 'otlp', out, redacts)
          const expected = Buffer.from(oneShotText(trace, 'otlp', redacts), 'utf8')
          expect(firstDifference(readFileSync(out), expected), name).toBe(-1)
        }
        expect(tempFilesIn(dir)).toEqual([])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it(`is byte for byte the one-shot text, ${redacts ? 'redacted' : 'as recorded'}, at the default path`, async () => {
      const trace = await loadSession(
        { agent: 'claude-code', path: fixture('claude-code', 'subagent/session.jsonl') },
        { platform },
      )
      const dir = mkdtempSync(join(tmpdir(), 'at-otlp-default-'))
      const previousCwd = process.cwd()
      try {
        process.chdir(dir)
        await writeExport(trace, 'otlp', undefined, redacts)
        const written = readFileSync(defaultExportPath(trace.session.id, 'otlp'))
        expect(firstDifference(written, Buffer.from(oneShotText(trace, 'otlp', redacts), 'utf8'))).toBe(-1)
        expect(tempFilesIn(dir)).toEqual([])
      } finally {
        process.chdir(previousCwd)
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('writes a document larger than any one string it serializes', async () => {
    // Many tool calls whose arguments make a document past the limit below, with every leaf well under it.
    const source = { file: 'f.jsonl', offset: 0, length: 1, line: 1 }
    const calls = 2_000
    const events: Trace['events'] = []
    for (let index = 0; index < calls; index += 1) {
      const callId = `call-${index}`
      events.push({
        id: `c${index}`,
        seq: index * 2,
        ts: index * 2 + 1,
        kind: 'tool_call',
        payload: { callId, name: 'Read', args: { path: `${index} ${'x'.repeat(2_000)}` } },
        source,
      })
      events.push({
        id: `o${index}`,
        seq: index * 2 + 1,
        ts: index * 2 + 2,
        kind: 'tool_result',
        payload: { callId, output: 'ok' },
        source,
      })
    }
    const trace: Trace = {
      schema: 'estela',
      agent: 'test',
      session: { id: 's-wide' },
      capabilities: [],
      agents: [{ id: 'main' }],
      events,
      skipped: [],
    }
    const dir = mkdtempSync(join(tmpdir(), 'at-otlp-wide-'))
    // V8's limit on one string, at a size a test can reach: a longer `JSON.stringify` result fails as V8's would.
    const limit = 1024 * 1024
    const stringify = JSON.stringify
    const spy = vi
      .spyOn(JSON, 'stringify')
      .mockImplementation((value, replacer, space) => withinLimit(stringify(value, replacer, space), limit))
    try {
      const out = join(dir, 'wide.otlp.json')
      await writeExport(trace, 'otlp', out, true)
      spy.mockRestore()
      const written = readFileSync(out)
      expect(written.length).toBeGreaterThan(limit)
      expect(firstDifference(written, Buffer.from(oneShotText(trace, 'otlp', true), 'utf8'))).toBe(-1)
    } finally {
      spy.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('staged export writes and failure semantics', () => {
  /** A writer that gets some bytes out, keeps its handle in `held`, then fails. */
  function failingAfterWrite(failure: Error, held: { handle?: FileHandle }): (handle: FileHandle) => Promise<void> {
    return async handle => {
      held.handle = handle
      await handle.writeFile('{"partial":', 'utf8')
      throw failure
    }
  }

  /** A writer that fails before writing any bytes, as a serialization error can. */
  function failingBeforeWrite(failure: Error, held: { handle?: FileHandle }): (handle: FileHandle) => Promise<void> {
    return async handle => {
      held.handle = handle
      throw failure
    }
  }

  /** A writer that completes its write, then makes `handle.close()` release the fd and throw `closeFailure`. */
  function failingCloseOnly(closeFailure: Error): (handle: FileHandle) => Promise<void> {
    return async handle => {
      await handle.writeFile('{"ok":true}\n', 'utf8')
      const release = handle.close.bind(handle)
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        await release().catch(() => undefined)
        throw closeFailure
      })
    }
  }

  it('closes the handle, cleans up staging, and keeps the default name free on failure', async () => {
    const failure = new Error('disk went away')
    const dir = mkdtempSync(join(tmpdir(), 'at-export-fail-'))
    const previousCwd = process.cwd()
    try {
      process.chdir(dir)
      const held: { handle?: FileHandle } = {}
      await expect(writeDefaultUnique('s-fail', 'otlp', homeDir(), failingAfterWrite(failure, held))).rejects.toBe(
        failure,
      )
      const first = defaultExportPath('s-fail', 'otlp')
      await expect(lstat(first)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(held.handle?.writeFile('x', 'utf8')).rejects.toMatchObject({ code: 'EBADF' })
      expect(tempFilesIn(dir)).toEqual([])

      const whole = async (handle: FileHandle): Promise<void> => {
        await handle.writeFile('{}', 'utf8')
      }
      expect(await writeDefaultUnique('s-fail', 'otlp', homeDir(), whole)).toBe(first)
      expect(readFileSync(first, 'utf8')).toBe('{}')
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      process.chdir(previousCwd)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves an existing --out export on failure before any bytes, after partial output, or on close', async () => {
    const writeFailure = new Error('serialization failed')
    const closeFailure = new Error('close: input/output error')
    const dir = mkdtempSync(join(tmpdir(), 'at-export-preserve-'))
    try {
      const out = join(dir, 'out.otlp.json')
      writeFileSync(out, 'previous export', 'utf8')

      const beforeHeld: { handle?: FileHandle } = {}
      await expect(writeExplicitTarget(out, homeDir(), failingBeforeWrite(writeFailure, beforeHeld))).rejects.toBe(
        writeFailure,
      )
      expect(readFileSync(out, 'utf8')).toBe('previous export')
      await expect(beforeHeld.handle?.writeFile('x', 'utf8')).rejects.toMatchObject({ code: 'EBADF' })
      expect(tempFilesIn(dir)).toEqual([])

      const partialHeld: { handle?: FileHandle } = {}
      await expect(writeExplicitTarget(out, homeDir(), failingAfterWrite(writeFailure, partialHeld))).rejects.toBe(
        writeFailure,
      )
      expect(readFileSync(out, 'utf8')).toBe('previous export')
      await expect(partialHeld.handle?.writeFile('x', 'utf8')).rejects.toMatchObject({ code: 'EBADF' })
      expect(tempFilesIn(dir)).toEqual([])

      await expect(writeExplicitTarget(out, homeDir(), failingCloseOnly(closeFailure))).rejects.toBe(closeFailure)
      expect(readFileSync(out, 'utf8')).toBe('previous export')
      expect(tempFilesIn(dir)).toEqual([])

      const fresh = join(dir, 'fresh.otlp.json')
      await expect(writeExplicitTarget(fresh, homeDir(), failingCloseOnly(closeFailure))).rejects.toBe(closeFailure)
      await expect(lstat(fresh)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      vi.restoreAllMocks()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('handles close-only failures on the default path and never deletes a concurrently created file', async () => {
    const closeFailure = new Error('close: input/output error')
    const writeFailure = new Error('write failed')
    const dir = mkdtempSync(join(tmpdir(), 'at-export-concurrent-'))
    const previousCwd = process.cwd()
    try {
      process.chdir(dir)
      const first = defaultExportPath('s-conc', 'otlp')
      await expect(writeDefaultUnique('s-conc', 'otlp', homeDir(), failingCloseOnly(closeFailure))).rejects.toBe(
        closeFailure,
      )
      await expect(lstat(first)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(tempFilesIn(dir)).toEqual([])

      // Another process writes `first` while our export is in flight and then fails: `first` stays untouched.
      const concurrentFail = async (handle: FileHandle): Promise<never> => {
        await handle.writeFile('{"partial":', 'utf8')
        writeFileSync(first, 'completed by another export', 'utf8')
        throw writeFailure
      }
      await expect(writeDefaultUnique('s-conc', 'otlp', homeDir(), concurrentFail)).rejects.toBe(writeFailure)
      expect(readFileSync(first, 'utf8')).toBe('completed by another export')
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      process.chdir(previousCwd)
      vi.restoreAllMocks()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves the primary error when cleanup close or staging removal also fails', async () => {
    const failure = new Error('disk went away')
    const dir = mkdtempSync(join(tmpdir(), 'at-export-cleanup-fail-'))
    const previousCwd = process.cwd()
    const closeFails = async (handle: FileHandle): Promise<never> => {
      const release = handle.close.bind(handle)
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        await release().catch(() => undefined)
        throw new Error('close: input/output error')
      })
      throw failure
    }
    const rmFails = async (): Promise<never> => {
      throw new Error('unlink: permission denied')
    }
    try {
      process.chdir(dir)
      await expect(writeDefaultUnique('s-close', 'otlp', homeDir(), closeFails)).rejects.toBe(failure)
      await expect(lstat(defaultExportPath('s-close', 'otlp'))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(tempFilesIn(dir)).toEqual([])

      const out = join(dir, 'out.otlp.json')
      writeFileSync(out, 'keep existing', 'utf8')
      await expect(writeExplicitTarget(out, homeDir(), closeFails, { removeFile: rmFails })).rejects.toBe(failure)
      expect(readFileSync(out, 'utf8')).toBe('keep existing')
    } finally {
      process.chdir(previousCwd)
      vi.restoreAllMocks()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses an --out path replaced by a symlink during staging, leaving the link and target untouched', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'at-export-race-link-'))
    try {
      const victim = join(dir, 'victim.txt')
      writeFileSync(victim, 'keep-me', 'utf8')
      const out = join(dir, 'out.otlp.json')
      const writer = async (handle: FileHandle): Promise<void> => {
        await handle.writeFile('{}', 'utf8')
        symlinkSync(victim, out)
      }
      await expect(writeExplicitTarget(out, homeDir(), writer)).rejects.toBeInstanceOf(ExportPathError)
      expect((await lstat(out)).isSymbolicLink()).toBe(true)
      expect(readFileSync(victim, 'utf8')).toBe('keep-me')
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform === 'win32')('refuses an existing non-regular --out entry such as a FIFO', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'at-export-fifo-'))
    try {
      const fifo = join(dir, 'pipe.otlp.json')
      execFileSync('mkfifo', [fifo])
      let ran = false
      await expect(
        writeExplicitTarget(fifo, homeDir(), async () => {
          ran = true
        }),
      ).rejects.toThrow(/not a regular file/)
      expect(ran).toBe(false)
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
