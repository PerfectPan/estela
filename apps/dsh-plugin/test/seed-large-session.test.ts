import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEstelaCore } from '@rivus/estela-server/core'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import * as z from 'zod/mini'
import { seedLargeSession } from './seed-large-session.mjs'
import { encodeWorkspaceDir } from './seed-session.mjs'

const VIEW_BUDGET_BYTES = 12 * 1000 * 1000

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('seedLargeSession (#198 DSH-8 generator)', () => {
  it('generates a multi-frame dsh v4 zstd session past targetBytes that triggers 12 MB view fitting and full event reload', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-large-gen-'))
    dirs.push(root)

    // 25 MB decompressed (~925 turns, ~2,775 8 KB tool outputs) exceeds 12 MB at maxString=4096 so fitView lowers maxString.
    const seeded = seedLargeSession({
      home: join(root, 'dsh'),
      cwd: join(root, 'work'),
      targetBytes: 25_000_000,
    })

    expect(seeded.decompressedBytes).toBeGreaterThanOrEqual(25_000_000)
    expect(seeded.compressedBytes).toBeGreaterThan(0)
    expect(seeded.compressedBytes).toBeLessThan(seeded.decompressedBytes)
    expect(seeded.longOutputs).toBeGreaterThan(2_000)

    const traceId = 'large-dsh'
    const core = createEstelaCore({
      redacts: true,
      resolve: id => (id === traceId ? { key: traceId, target: { path: seeded.logPath } } : undefined),
    })

    const view = await core.store.view(traceId)
    const viewPayloadBytes = Buffer.byteLength(JSON.stringify(view))
    expect(viewPayloadBytes).toBeLessThanOrEqual(VIEW_BUDGET_BYTES)
    expect(view.trace.view?.withinBudget).toBe(true)
    expect(view.trace.view?.maxString).toBeLessThan(4_096)
    expect(view.trace.view?.maxString).toBeGreaterThanOrEqual(256)

    const longestInView = view.trace.events.find(
      event => event.kind === 'tool_result' && event.payload.callId === seeded.longest.callId,
    )
    expect(longestInView).toBeDefined()
    expect(longestInView!.payload.$truncated).toEqual([['output']])
    const cappedOutput = z.parse(z.string(), longestInView!.kind === 'tool_result' ? longestInView!.payload.output : '')
    expect(cappedOutput.length).toBe(view.trace.view!.maxString)
    expect(cappedOutput).not.toContain(seeded.longest.tailMarker)

    const full = await core.store.event(traceId, longestInView!.id)
    const fullOutput = z.parse(z.string(), full.kind === 'tool_result' ? full.payload.output : '')
    expect(fullOutput.length).toBe(seeded.longest.length)
    expect(fullOutput).toContain(seeded.longest.tailMarker)
    expect(full.original).toBeDefined()
  })

  it('always emits turn 1 and validates longestOutputBytes even for tiny targetBytes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-large-small-'))
    dirs.push(root)

    expect(() =>
      seedLargeSession({
        home: join(root, 'dsh-invalid'),
        cwd: join(root, 'work-invalid'),
        targetBytes: 100,
        longestOutputBytes: 4_096,
      }),
    ).toThrow(/longestOutputBytes/)

    const seeded = seedLargeSession({
      home: join(root, 'dsh'),
      cwd: join(root, 'work'),
      targetBytes: 100,
    })

    expect(seeded.turns).toBe(1)
    expect(seeded.decompressedBytes).toBeGreaterThanOrEqual(seeded.longest.length)

    const traceId = 'tiny-large-dsh'
    const core = createEstelaCore({
      redacts: true,
      resolve: id => (id === traceId ? { key: traceId, target: { path: seeded.logPath } } : undefined),
    })
    const view = await core.store.view(traceId)
    const longestInView = view.trace.events.find(
      event => event.kind === 'tool_result' && event.payload.callId === seeded.longest.callId,
    )
    expect(longestInView).toBeDefined()
    const full = await core.store.event(traceId, longestInView!.id)
    const fullOutput = z.parse(z.string(), full.kind === 'tool_result' ? full.payload.output : '')
    expect(fullOutput.length).toBe(seeded.longest.length)
    expect(fullOutput).toContain(seeded.longest.tailMarker)
  })

  it('encodes workspace paths using dsh projectKey escaping and length rules', () => {
    expect(encodeWorkspaceDir('/tmp/work')).toBe('--tmp-work--')
    expect(encodeWorkspaceDir('/tmp/My Project')).toBe('--tmp-My~0020Project--')
    expect(encodeWorkspaceDir('/tmp/~user/dir')).toBe('--tmp-~007Euser-dir--')
    expect(encodeWorkspaceDir('D:\\temp\\work')).toBe('--D-temp-work--')
    expect(encodeWorkspaceDir('D:\\temp\\My Project')).toBe('--D-temp-My~0020Project--')
    expect(encodeWorkspaceDir('/')).toBe('--root--')
    const longEncoded = encodeWorkspaceDir(`/${'a'.repeat(300)}`)
    expect(longEncoded.length).toBe(255)
    expect(longEncoded.startsWith('--')).toBe(true)
    expect(longEncoded.endsWith('--')).toBe(true)

    const root = mkdtempSync(join(tmpdir(), 'dsh-large-space-'))
    dirs.push(root)
    const seeded = seedLargeSession({
      home: join(root, 'dsh'),
      cwd: join(root, 'My Project'),
      targetBytes: 100,
    })
    expect(seeded.sessionDir).toContain('My~0020Project--')
  })
})
