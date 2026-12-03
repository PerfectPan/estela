import type { EstelaServerOptions } from '@rivus/estela-server'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { runMcp } from './mcp.ts'

/** What `runMcp` last handed `createEstelaServer`; the real one reads this user's agent folders and index. */
let asked: Omit<EstelaServerOptions, 'app'> | undefined

vi.mock('../../server.ts', () => ({
  createEstelaServer: (options: Omit<EstelaServerOptions, 'app'>) => {
    asked = options
    return {
      definition: { id: 'estela-test' },
      catalog: { indexUnavailable: undefined, startedFromIndex: false, unreadableRoots: [], start: async () => {} },
      openLaunch: async () => undefined,
      close: () => {},
    }
  },
}))

vi.mock('devframe/adapters/mcp', () => ({
  createMcpServer: async () => {},
}))

// The command installs signal handlers for the rest of the process; a test must not keep them.
vi.mock('../close-on-signal.ts', () => ({ closeOnSignal: () => () => {} }))

afterEach(() => {
  vi.restoreAllMocks()
  asked = undefined
})

describe('runMcp', () => {
  it('hands --no-index to the server as a catalog without the index, and the default as one with it', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    await runMcp({ target: undefined, index: false })
    expect(asked?.catalog).toEqual({ index: false })
    expect(asked?.launch).toBeUndefined()

    await runMcp({ target: undefined, index: true })
    expect(asked?.catalog).toEqual({ index: true })
  })

  it('runs no catalog with a session, whatever --index says', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const target = { path: '/tmp/session.jsonl' }
    await runMcp({ target, index: false })
    expect(asked?.catalog).toBeUndefined()
    expect(asked?.launch).toBe(target)
  })
})
