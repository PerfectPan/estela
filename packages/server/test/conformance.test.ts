import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createNodePlatform } from '@rivus/agent-kit/node'
import { projectTurns, reconstruct } from '@rivus/estela-kernel'
import { builtinAdapters, keepsSessionsInDatabase } from '../src/sessions/adapters.ts'
import {
  sessionAdapterConformance,
  type ConformanceSession,
  type SessionAdapterFixtures,
} from '@rivus/agent-kit/testing'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { DISCOVERY_ROOTS, LISTS_NOT_ROOT, OVERSIZED, SUITES } from './support/conformance-suites.ts'
import { loadSession } from '../src/sessions/load.ts'
import { toKitPath } from '../src/sessions/target.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '../../..')
/** A path in the form the server hands the kit: the kit's conformance runner calls the adapters directly. */
const kitJoin = (...parts: string[]): string => toKitPath(join(...parts))
const fixturesOf = (agent: string): string => kitJoin(repo, 'fixtures/sessions', agent, 'conformance')
const platform = createNodePlatform()

/** Absolute paths for the session file and its side files. */
function sessionsOf(root: string, sessions: ConformanceSession[]): ConformanceSession[] {
  return sessions.map(session => ({
    ...session,
    path: kitJoin(root, session.path),
    ...(session.files ? { files: session.files.map(file => kitJoin(root, file)) } : {}),
    ...(session.recordKeys
      ? {
          recordKeys: session.recordKeys.map(key => {
            const at = key.indexOf('\0')
            return `${kitJoin(root, key.slice(0, at))}${key.slice(at)}`
          }),
        }
      : {}),
  }))
}

const overRoots: string[] = []
/** The oversized session under a temp root of the adapter's own, so a discover run lists only that file. */
function oversizedOf(agent: string): SessionAdapterFixtures['oversized'] {
  const oversized = OVERSIZED[agent]
  if (oversized === undefined) {
    return undefined
  }
  const root = toKitPath(mkdtempSync(join(tmpdir(), `at-conformance-${agent}-`)))
  overRoots.push(root)
  const file = kitJoin(root, oversized.file)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, oversized.content())
  return { root, file }
}
afterAll(() => {
  for (const root of overRoots) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('session adapter conformance', () => {
  it('covers every built-in adapter', () => {
    expect(SUITES.map(([agent]) => agent).toSorted()).toEqual(Object.keys(builtinAdapters).toSorted())
  })
  for (const [agent, sessions] of SUITES) {
    const adapter = builtinAdapters[agent]!
    const oversized = oversizedOf(agent)
    const subdirectory = DISCOVERY_ROOTS[agent]
    const fixtures: SessionAdapterFixtures = {
      platform,
      root: subdirectory === undefined ? fixturesOf(agent) : kitJoin(fixturesOf(agent), subdirectory),
      sessions: sessionsOf(fixturesOf(agent), sessions),
      ...(oversized === undefined ? {} : { oversized }),
      ...(LISTS_NOT_ROOT.has(agent) ? { listsRoot: false } : {}),
    }
    describe(`${agent} conformance`, () => {
      // The kit's runner contract, as its own tests wire it: the check brings its title and
      // its assertions, and a failure rejects with the kit's message.
      for (const { name, run } of sessionAdapterConformance(adapter, fixtures)) {
        it(`${agent} ${name}`, async () => {
          await expect(run()).resolves.toBeUndefined()
        })
      }
    })
  }
})

describe('database agents', () => {
  // The catalog's database rules (`keepsSessionsInDatabase`) are a list the kit does not supply, so a new reader
  // whose records are SQLite rows must be added to it.
  for (const [agent, sessions] of SUITES) {
    it(`${agent} is a database agent exactly when its records are SQLite rows`, async () => {
      const [first] = sessionsOf(fixturesOf(agent), [...sessions])
      const loaded = await builtinAdapters[agent]!.load(platform, {
        agent,
        path: first!.path,
        ...(first!.sessionId === undefined ? {} : { sessionId: first!.sessionId }),
      })
      expect(loaded.ok).toBe(true)
      const rows = loaded.ok && loaded.value.events.some(event => event.source.sqlite !== undefined)
      expect(rows).toBe(keepsSessionsInDatabase(agent))
    })
  }
})

describe('unknown generations fail loud on the repo fixtures', () => {
  const cases: [string, string][] = [
    ['claude-code', 'fixtures/sessions/claude-code/unknown-generation/session.jsonl'],
    ['codex', 'fixtures/sessions/codex/unknown-generation/rollout-bad.jsonl'],
    ['grok', 'fixtures/sessions/grok/unknown-generation'],
    ['pi', 'fixtures/sessions/pi/unknown-generation/session.jsonl'],
    ['dsh', 'fixtures/sessions/dsh/unknown-generation/session.v4.jsonl'],
  ]
  for (const [agent, relative] of cases) {
    it(`${agent} unknown generation`, async () => {
      await expect(loadSession({ path: join(repo, relative) }, { platform })).rejects.toThrow(
        'unknown format generation',
      )
    })
  }
})

describe('claude-code host context stays in its own turn', () => {
  it('starts the turn at the record, keeps the tool result with its call, and matches the inspector', async () => {
    const trace = await loadSession(
      { path: join(repo, 'fixtures/sessions/claude-code/conformance/host-context/session.jsonl') },
      { platform },
    )
    const turns = projectTurns(trace)
    expect(turns).toHaveLength(4)
    // Full ledger: a record's host blocks (IDE context, system reminder) open their own
    // turn; the tool result stays with its call's turn, the user text starts the next.
    expect(turns.map(turn => turn.eventIds)).toEqual([
      ['u1', 'request:msg-1', 'a1'],
      ['u2', 'u2:1', 'request:msg-2', 'a2'],
      ['u3', 'u3:1', 'request:msg-3', 'a3', 'u4'],
      ['u4:1', 'request:msg-4', 'a4'],
    ])
    expect(turns.map(turn => turn.promptEventId)).toEqual(['u1', 'u2:1', 'u3:1', 'u4:1'])
    const byId = new Map(trace.events.map(event => [event.id, event]))
    // The host block opens its record's turn and is marked injected.
    expect(byId.get('u2')?.payload.injected).toBe(true)
    expect(byId.get('u3')?.payload.injected).toBe(true)
    // The inspector's current turn matches the ledger: the reminder record from 'a3',
    // and the tool result stays out of the turn its user text starts.
    const atCall = reconstruct(trace, 'a3')
    expect(atCall.slots?.find(slot => slot.name === 'currentTurn')?.eventIds).toEqual(['u3', 'u3:1', 'a3'])
    const atLast = reconstruct(trace, 'a4')
    expect(atLast.slots?.find(slot => slot.name === 'currentTurn')?.eventIds).toEqual(['u4:1', 'a4'])
    expect(atLast.slots?.find(slot => slot.name === 'messages')?.eventIds).toContain('u4')
  })
})
