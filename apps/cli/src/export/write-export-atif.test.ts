import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { lstat, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createNodePlatform } from '@rivus/agent-kit/node'
import { snapshotPricing, toAtif } from '@rivus/estela-kernel'
import { homeDir } from '@rivus/estela-runtime-node'
import type { Trace } from '@rivus/estela-schema'
import { homeRedaction, loadSession } from '@rivus/estela-server'
import { describe, expect, it, vi } from 'vite-plus/test'
import { defaultExportPath, writeDefaultUnique, writeExplicitTarget, writeExport } from './write-export.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '../../../..')
const fixture = (agent: string, relative: string): string =>
  join(repo, 'fixtures/sessions', agent, 'conformance', relative)
const platform = createNodePlatform()

/**
 * Every registered agent's conformance fixture sessions, with whether the session holds at least one event ATIF can
 * export (sessions containing only unknown records cannot produce an ATIF step).
 */
const ATIF_FIXTURES: readonly (readonly [agent: string, relative: string, exports: boolean, sessionId?: string])[] = [
  ['claude-code', 'plain/session.jsonl', true],
  ['claude-code', 'compaction/session.jsonl', true],
  ['claude-code', 'subagent/session.jsonl', true],
  ['claude-code', 'unknown-type/session.jsonl', true],
  ['claude-code', 'regroup/session.jsonl', true],
  ['claude-code', 'prompt-snapshot/session.jsonl', true],
  ['claude-code', 'host-context/session.jsonl', true],
  ['codex', 'rollout-plain.jsonl', true],
  ['codex', 'rollout-token-count.jsonl', true],
  ['codex', 'rollout-compaction.jsonl', true],
  ['codex', 'rollout-subagent.jsonl', true],
  ['codex', 'rollout-unknown.jsonl', true],
  ['codex', 'rollout-features.jsonl', true],
  ['copilot', 'session-state/sess-1/events.jsonl', true],
  ['grok', 'plain/updates.jsonl', true],
  ['grok', 'compaction/updates.jsonl', true],
  ['grok', 'subagent/updates.jsonl', true],
  ['grok', 'unknown-type/updates.jsonl', false],
  ['pi', 'plain/session.jsonl', true],
  ['pi', 'compaction/session.jsonl', true],
  ['pi', 'prompt/session.jsonl', true],
  ['pi', 'unknown-type/session.jsonl', false],
  ['gemini-cli', 'plain/chats/session-1.jsonl', true],
  ['gemini-cli', 'compaction/chats/session-1.jsonl', true],
  ['gemini-cli', 'message-update/chats/session-1.jsonl', true],
  ['gemini-cli', 'unknown-type/chats/session-1.jsonl', false],
  ['dsh', 'plain/session.v4.jsonl', true],
  ['dsh', 'plain/session.v4.jsonl.zstd', true],
  ['dsh', 'timed/session.v4.jsonl', true],
  ['dsh', 'parent/session.v4.jsonl', true],
  ['dsh', 'hooks/session.v4.jsonl', true],
  ['dsh', 'compaction/session.v4.jsonl', true],
  ['dsh', 'unknown-type/session.v4.jsonl', false],
  ['opencode', 'opencode.db', true, 'ses_smoke'],
  ['opencode', 'opencode.db', true, 'ses_features'],
  ['opencode', 'opencode.db', true, 'ses_plain'],
  ['opencode', 'opencode.db', true, 'ses_unknown'],
  ['qoder', 'projects/-u-me-work/s-1.jsonl', true],
  ['qoder', 'projects/-u-me-work/s-hooks.jsonl', true],
  ['kimi', 'sessions/wd_demo_111111111111/session_demo-1/agents/main/wire.jsonl', true],
  ['kimi', 'sessions/wd_demo_111111111111/session_demo-2/agents/main/wire.jsonl', true],
  ['kimi', 'sessions/wd_demo_111111111111/session_demo-3/agents/main/wire.jsonl', true],
  ['agy', 'antigravity-cli/brain/conv-1/.system_generated/logs/transcript_full.jsonl', true],
  ['zcode', 'cli/db/db.sqlite', true, 'ses_fork'],
  ['zcode', 'cli/db/db.sqlite', true, 'ses_features'],
  ['zcode', 'cli/db/db.sqlite', true, 'ses_plain'],
  ['zcode', 'cli/db/db.sqlite', true, 'ses_unknown'],
  ['zcode', 'cli/db/db.sqlite', true, 'ses_order'],
  ['zcode', 'cli/db/db.sqlite', true, 'ses_snapshot'],
  ['dim', 'dimcode.sqlite', true, 's1'],
  ['auggie', 'sessions-v2/--work-project--/session-1.jsonl', true, 'session-1'],
  ['cline', 'data/sessions/demo/demo.messages.json', true, 'demo'],
  ['goose', 'sessions/sessions.db', true, 's1'],
  ['goose', 'sessions/sessions.db', true, 'fork'],
  ['kilo', 'kilo.db', true, 's1'],
  ['qwen-code', 'projects/demo/chats/sess-1.jsonl', true, 'sess-1'],
]

/** The one-shot ATIF text: `toAtif` with snapshot pricing, redacted as the server does when `redacts`, then one `JSON.stringify`. */
function oneShotAtif(trace: Trace, redacts: boolean): string {
  const value = toAtif(trace, { pricing: snapshotPricing() })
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

/** Every exportable ATIF source: all exportable conformance fixtures of every registered agent plus the demo trace. */
async function atifSources(): Promise<[string, Trace][]> {
  const sources: [string, Trace][] = []
  for (const [agent, relative, exports, sessionId] of ATIF_FIXTURES) {
    if (!exports) {
      continue
    }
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

/**
 * Uncompacted synthetic trace whose ATIF document exceeds `1 MiB` while each individual serialized leaf stays small.
 * Includes nested tool arguments with colliding redacted keys and an embedded subagent trajectory.
 */
function wideAtifTrace(steps: number, trailingLeafChars = 0): Trace {
  const source = { file: 'f.jsonl', offset: 0, length: 1, line: 1 }
  const events: Trace['events'] = []
  let seq = 0
  for (let index = 0; index < steps; index += 1) {
    const callId = `call-${index}`
    const requestId = `req-${index}`
    events.push({
      id: `u${index}`,
      seq: seq++,
      ts: seq * 10,
      kind: 'user',
      payload: { text: `step ${index} prompt ${'p'.repeat(120)}` },
      source,
    })
    events.push({
      id: `c${index}`,
      seq: seq++,
      ts: seq * 10,
      requestId,
      kind: 'tool_call',
      payload: {
        callId,
        name: 'Read',
        args: {
          path: `${homeDir()}/project/file-${index}.ts`,
          nested: { 'sk-aaaaaaaaaaaaaaaa/a.ts': index, 'sk-bbbbbbbbbbbbbbbb/a.ts': index + 1 },
          body: 'x'.repeat(1_200),
        },
      },
      source,
    })
    events.push({
      id: `o${index}`,
      seq: seq++,
      ts: seq * 10,
      requestId,
      kind: 'tool_result',
      payload: { callId, output: `out-${index}: ${'y'.repeat(1_200)}` },
      source,
    })
    events.push({
      id: `a${index}`,
      seq: seq++,
      ts: seq * 10,
      requestId,
      kind: 'assistant',
      payload: { text: `reply ${index}` },
      source,
    })
  }
  events.push({
    id: 'sub-u0',
    seq: seq++,
    ts: seq * 10,
    agentId: 'sub-1',
    kind: 'user',
    payload: { text: 'subagent task' },
    source,
  })
  events.push({
    id: 'sub-a0',
    seq: seq++,
    ts: seq * 10,
    agentId: 'sub-1',
    kind: 'assistant',
    payload: { text: 'subagent done' },
    source,
  })
  if (trailingLeafChars > 0) {
    events.push({
      id: 'u-tail',
      seq: seq++,
      ts: seq * 10,
      kind: 'user',
      payload: { text: 'z'.repeat(trailingLeafChars) },
      source,
    })
  }
  return {
    schema: 'estela',
    agent: 'test',
    session: { id: 's-atif-wide' },
    capabilities: [],
    agents: [{ id: 'main' }, { id: 'sub-1', parentId: 'main', spawnEventId: 'c0' }],
    events,
    skipped: [],
  }
}

describe('ATIF export file', () => {
  it('covers every fixture agent directory under fixtures/sessions', () => {
    const fixtureAgents = readdirSync(join(repo, 'fixtures/sessions'))
      .filter(name => !name.startsWith('.'))
      .toSorted()
    const testedAgents = [...new Set(ATIF_FIXTURES.map(([agent]) => agent))].toSorted()
    expect(testedAgents).toEqual(fixtureAgents)
  })

  for (const redacts of [true, false]) {
    it(`is byte for byte the one-shot text, ${redacts ? 'redacted' : 'as recorded'}, through --out`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'at-atif-bytes-'))
      try {
        for (const [name, trace] of await atifSources()) {
          const out = join(dir, 'out.atif.json')
          await writeExport(trace, 'atif', out, redacts)
          const expected = Buffer.from(oneShotAtif(trace, redacts), 'utf8')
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
      const dir = mkdtempSync(join(tmpdir(), 'at-atif-default-'))
      const previousCwd = process.cwd()
      try {
        process.chdir(dir)
        await writeExport(trace, 'atif', undefined, redacts)
        const written = readFileSync(defaultExportPath(trace.session.id, 'atif'))
        expect(firstDifference(written, Buffer.from(oneShotAtif(trace, redacts), 'utf8'))).toBe(-1)
        expect(tempFilesIn(dir)).toEqual([])
      } finally {
        process.chdir(previousCwd)
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }

  it('writes an ATIF document larger than any one string it serializes', async () => {
    const trace = wideAtifTrace(600)
    const dir = mkdtempSync(join(tmpdir(), 'at-atif-wide-'))
    // V8's limit on one string, at a size a test can reach: a longer `JSON.stringify` result fails as V8's would.
    const limit = 1024 * 1024
    const stringify = JSON.stringify
    const spy = vi
      .spyOn(JSON, 'stringify')
      .mockImplementation((value, replacer, space) => withinLimit(stringify(value, replacer, space), limit))
    try {
      const redactedOut = join(dir, 'wide-redacted.atif.json')
      const openOut = join(dir, 'wide-open.atif.json')
      await writeExport(trace, 'atif', redactedOut, true)
      await writeExport(trace, 'atif', openOut, false)
      spy.mockRestore()

      const redactedBytes = readFileSync(redactedOut)
      const openBytes = readFileSync(openOut)
      expect(redactedBytes.length).toBeGreaterThan(limit)
      expect(openBytes.length).toBeGreaterThan(limit)
      expect(firstDifference(redactedBytes, Buffer.from(oneShotAtif(trace, true), 'utf8'))).toBe(-1)
      expect(firstDifference(openBytes, Buffer.from(oneShotAtif(trace, false), 'utf8'))).toBe(-1)
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      spy.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('ATIF staged failure semantics', () => {
  it('refuses non-exportable sessions without touching --out or leaving staging files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'at-atif-empty-'))
    const previousCwd = process.cwd()
    try {
      process.chdir(dir)
      const existingOut = join(dir, 'existing.atif.json')
      writeFileSync(existingOut, 'previous atif export', 'utf8')
      for (const [agent, relative, exports, sessionId] of ATIF_FIXTURES) {
        if (exports) {
          continue
        }
        const trace = await loadSession(
          { agent, path: fixture(agent, relative), ...(sessionId ? { sessionId } : {}) },
          { platform },
        )
        await expect(writeExport(trace, 'atif', existingOut, true)).rejects.toThrow(
          'No events an ATIF step can come from',
        )
        expect(readFileSync(existingOut, 'utf8')).toBe('previous atif export')
        await expect(writeExport(trace, 'atif', undefined, true)).rejects.toThrow(
          'No events an ATIF step can come from',
        )
        await expect(lstat(defaultExportPath(trace.session.id, 'atif'))).rejects.toMatchObject({ code: 'ENOENT' })
      }
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      process.chdir(previousCwd)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves --out and cleans up staging when piecewise ATIF serialization fails after flushing bytes', async () => {
    // 500 steps (> 1 MiB) flush at least one chunk to the staging handle before the trailing 4 KB leaf triggers the limit.
    const trace = wideAtifTrace(500, 4_000)
    const dir = mkdtempSync(join(tmpdir(), 'at-atif-midfail-'))
    const previousCwd = process.cwd()
    const limit = 3_000
    const stringify = JSON.stringify
    const spy = vi
      .spyOn(JSON, 'stringify')
      .mockImplementation((value, replacer, space) => withinLimit(stringify(value, replacer, space), limit))
    try {
      process.chdir(dir)
      const existingOut = join(dir, 'existing.atif.json')
      writeFileSync(existingOut, 'previous atif export', 'utf8')
      await expect(writeExport(trace, 'atif', existingOut, true)).rejects.toThrow('Invalid string length')
      expect(readFileSync(existingOut, 'utf8')).toBe('previous atif export')
      expect(tempFilesIn(dir)).toEqual([])

      const freshOut = join(dir, 'fresh.atif.json')
      await expect(writeExport(trace, 'atif', freshOut, true)).rejects.toThrow('Invalid string length')
      await expect(lstat(freshOut)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(tempFilesIn(dir)).toEqual([])

      await expect(writeExport(trace, 'atif', undefined, true)).rejects.toThrow('Invalid string length')
      await expect(lstat(defaultExportPath(trace.session.id, 'atif'))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      spy.mockRestore()
      process.chdir(previousCwd)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('closes the handle, cleans up staging, and keeps the default .atif.json name free on write or close failure', async () => {
    const writeFailure = new Error('disk went away')
    const closeFailure = new Error('close: input/output error')
    const dir = mkdtempSync(join(tmpdir(), 'at-atif-stage-'))
    const previousCwd = process.cwd()
    try {
      process.chdir(dir)
      const held: { handle?: FileHandle } = {}
      const failAfterWrite = async (handle: FileHandle): Promise<void> => {
        held.handle = handle
        await handle.writeFile('{"schema_version":', 'utf8')
        throw writeFailure
      }
      const failCloseOnly = async (handle: FileHandle): Promise<void> => {
        await handle.writeFile('{"schema_version":"ATIF-v1.8"}\n', 'utf8')
        const release = handle.close.bind(handle)
        vi.spyOn(handle, 'close').mockImplementation(async () => {
          await release().catch(() => undefined)
          throw closeFailure
        })
      }

      const first = defaultExportPath('s-atif-fail', 'atif')
      await expect(writeDefaultUnique('s-atif-fail', 'atif', homeDir(), failAfterWrite)).rejects.toBe(writeFailure)
      await expect(lstat(first)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(held.handle?.writeFile('x', 'utf8')).rejects.toMatchObject({ code: 'EBADF' })
      expect(tempFilesIn(dir)).toEqual([])

      await expect(writeDefaultUnique('s-atif-fail', 'atif', homeDir(), failCloseOnly)).rejects.toBe(closeFailure)
      await expect(lstat(first)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(tempFilesIn(dir)).toEqual([])

      const whole = async (handle: FileHandle): Promise<void> => {
        await handle.writeFile('{}\n', 'utf8')
      }
      expect(await writeDefaultUnique('s-atif-fail', 'atif', homeDir(), whole)).toBe(first)
      expect(readFileSync(first, 'utf8')).toBe('{}\n')
      expect(tempFilesIn(dir)).toEqual([])

      const out = join(dir, 'existing.atif.json')
      writeFileSync(out, 'keep existing atif', 'utf8')
      await expect(writeExplicitTarget(out, homeDir(), failAfterWrite)).rejects.toBe(writeFailure)
      expect(readFileSync(out, 'utf8')).toBe('keep existing atif')
      expect(tempFilesIn(dir)).toEqual([])

      await expect(writeExplicitTarget(out, homeDir(), failCloseOnly)).rejects.toBe(closeFailure)
      expect(readFileSync(out, 'utf8')).toBe('keep existing atif')
      expect(tempFilesIn(dir)).toEqual([])
    } finally {
      process.chdir(previousCwd)
      vi.restoreAllMocks()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
