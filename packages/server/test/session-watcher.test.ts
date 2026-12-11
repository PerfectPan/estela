import type { TraceFollowEvent } from '@rivus/estela-rpc'
import { EventEmitter } from 'node:events'
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNodePlatform } from '@rivus/agent-kit/node'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createEstelaCore } from '../src/core/estela-core.ts'
import { createSessionWatcher, type WatchFactory } from '../src/sessions/session-watcher.ts'

function failingWatchFactory(failDir: string): WatchFactory {
  return dir => {
    if (dir === failDir) {
      throw new Error('EMFILE: too many open files')
    }
    const emitter = new EventEmitter()
    return {
      on(event: 'error', cb: (error: Error) => void) {
        emitter.on(event, cb)
        return this
      },
      close() {
        emitter.removeAllListeners()
      },
    }
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) {
      return
    }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('timed out waiting for condition')
}

describe('SessionWatcher filesystem integration', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('falls back to stat polling on EMFILE and detects real appends and atomic rename rewrites', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'estela-watch-'))
    tempDirs.push(dir)
    const file = join(dir, 'session.jsonl')
    const claudeLine = (uuid: string, text: string) =>
      JSON.stringify({
        type: 'user',
        uuid,
        parentUuid: null,
        sessionId: 'sess-1',
        timestamp: '2026-12-10T00:00:00.000Z',
        cwd: dir,
        message: { role: 'user', content: text },
      })

    await writeFile(file, `${claudeLine('u1', 'first prompt')}\n`, 'utf8')
    const platform = createNodePlatform({ home: dir, env: {} })
    const core = createEstelaCore({
      platform,
      redacts: true,
      resolve: id => (id === 's1' ? { key: 's1', target: { agent: 'claude', path: file } } : undefined),
    })
    const initial = await core.store.view('s1')
    expect(initial.trace.events).toHaveLength(1)

    // 1. Force fs.watch to throw EMFILE -> degrades to stat polling and detects append.
    const pollWatcher = createSessionWatcher(core.store, {
      watch: failingWatchFactory(dir),
      debounceMs: 20,
      minCooldownMs: 20,
      pollIntervalMs: 40,
    })
    const pollEvents: TraceFollowEvent[] = []
    const pollHandle = await pollWatcher.follow('s1')
    pollHandle.onEvent(event => pollEvents.push(event))

    await new Promise(resolve => setTimeout(resolve, 60))
    await appendFile(file, `${claudeLine('u2', 'second prompt')}\n`, 'utf8')
    await waitFor(() => pollEvents.some(event => event.kind === 'append'))
    const appended = pollEvents.find(event => event.kind === 'append')!
    expect(appended.delta.events).toHaveLength(1)
    pollWatcher.close()

    // 2. Real fs.watch on temp dir: atomic rename rewrite triggers a reset event.
    const realWatcher = createSessionWatcher(core.store, {
      debounceMs: 30,
      minCooldownMs: 30,
      pollIntervalMs: 50,
    })
    const realEvents: TraceFollowEvent[] = []
    const realHandle = await realWatcher.follow('s1')
    realHandle.onEvent(event => realEvents.push(event))

    const tmp = join(dir, 'session.jsonl.tmp')
    await writeFile(tmp, `${claudeLine('u1', 'rewritten prompt')}\n`, 'utf8')
    await rename(tmp, file)
    await waitFor(() => realEvents.some(event => event.kind === 'reset'))
    expect(realEvents.some(event => event.kind === 'reset')).toBe(true)

    // Mid-session subagent directory creation is picked up without errors.
    const subDir = join(dir, 'session', 'subagents')
    await mkdir(subDir, { recursive: true })
    await writeFile(join(subDir, 'agent-1.jsonl'), `${claudeLine('sa1', 'subagent turn')}\n`, 'utf8')
    realWatcher.close()
    await expect(realWatcher.follow('s1')).rejects.toThrow('session watcher is closed')
  })

  it('discovers a dsh child log created after the parent recorded subagent/catalog', async () => {
    const root = await mkdtemp(join(tmpdir(), 'estela-dsh-sub-'))
    tempDirs.push(root)
    const projectDir = join(root, 'sessions', 'proj-1')
    const parentDir = join(projectDir, 'parent-1')
    const childDir = join(projectDir, 'child-1')
    await mkdir(parentDir, { recursive: true })

    const parentLog = join(parentDir, 'session.v4.jsonl')
    const now = Date.now()
    const parentLines = [
      { type: 'session', version: 4, id: 'parent-1', createdAt: now, cwd: root, isSeeded: false },
      {
        type: 'user/message',
        seq: 0,
        time: now + 1,
        surfaceOp: 'append',
        data: { role: 'user', content: [{ type: 'text', text: 'spawn child' }], source: { kind: 'user' }, id: 'u1' },
      },
      {
        type: 'subagent/catalog',
        seq: 1,
        time: now + 2,
        data: { version: 0, childId: 'child-1', childCreatedAt: now + 2, mode: 'continuable', label: 'worker' },
      },
    ]
    await writeFile(parentLog, `${parentLines.map(line => JSON.stringify(line)).join('\n')}\n`, 'utf8')

    const platform = createNodePlatform({ home: root, env: {} })
    const core = createEstelaCore({
      platform,
      redacts: true,
      resolve: id => (id === 'p1' ? { key: 'p1', target: { agent: 'dsh', path: parentLog } } : undefined),
    })

    const initial = await core.store.view('p1')
    expect(initial.trace.agents.find(a => a.id === 'child-1')?.unavailable).toBe(true)

    const watcher = createSessionWatcher(core.store, { debounceMs: 30, minCooldownMs: 30, pollIntervalMs: 50 })
    const events: TraceFollowEvent[] = []
    const handle = await watcher.follow('p1')
    handle.onEvent(event => events.push(event))

    await mkdir(childDir, { recursive: true })
    const childLines = [
      { type: 'session', version: 4, id: 'child-1', createdAt: now + 10, cwd: root, isSeeded: false },
      {
        type: 'user/message',
        seq: 0,
        time: now + 11,
        surfaceOp: 'append',
        data: { role: 'user', content: [{ type: 'text', text: 'child task' }], source: { kind: 'user' }, id: 'cu1' },
      },
    ]
    await writeFile(
      join(childDir, 'session.v4.jsonl'),
      `${childLines.map(line => JSON.stringify(line)).join('\n')}\n`,
      'utf8',
    )

    await waitFor(() => events.some(event => event.kind === 'append' || event.kind === 'reset'))
    const updated = await core.store.view('p1')
    expect(updated.trace.agents.find(a => a.id === 'child-1')?.unavailable).toBeUndefined()
    expect(updated.trace.events.some(event => event.agentId === 'child-1')).toBe(true)
    watcher.close()
  })
})
