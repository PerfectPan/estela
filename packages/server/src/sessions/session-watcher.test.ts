import type { TraceFollowEvent, TraceRefreshResult, TraceViewAppend, WatchedTarget } from '@rivus/estela-rpc'
import { EventEmitter } from 'node:events'
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNodePlatform } from '@rivus/agent-kit/node'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createEstelaCore } from '../core/estela-core.ts'
import { createSessionWatcher, type WatchableTraceStore, type WatchFactory } from './session-watcher.ts'

function fakeWatchFactory() {
  const listeners = new Map<string, (eventType: string, filename: string | Buffer | null) => void>()
  const emitters = new Map<string, EventEmitter>()
  const closed: string[] = []
  let failOn: Set<string> = new Set()

  const watch: WatchFactory = (dir, listener) => {
    if (failOn.has(dir)) {
      throw new Error('EMFILE: too many open files')
    }
    const emitter = new EventEmitter()
    listeners.set(dir, listener)
    emitters.set(dir, emitter)
    return {
      on(event: 'error', cb: (error: Error) => void) {
        emitter.on(event, cb)
        return this
      },
      close() {
        closed.push(dir)
        listeners.delete(dir)
        emitters.delete(dir)
      },
    }
  }

  return {
    watch,
    listeners,
    emitters,
    closed,
    setFailOn(dirs: string[]) {
      failOn = new Set(dirs)
    },
    trigger(dir: string, filename: string | null = null) {
      listeners.get(dir)?.('change', filename)
    },
    error(dir: string, err = new Error('watch failed')) {
      emitters.get(dir)?.emit('error', err)
    },
  }
}

function sampleDelta(traceId: string, baseRevision: number, revision: number): TraceViewAppend {
  return {
    traceId,
    baseRevision,
    revision,
    events: [
      {
        id: `e${revision}`,
        seq: revision,
        ts: revision * 1000,
        kind: 'user',
        payload: { text: `msg-${revision}` },
        source: { file: '0', offset: 0, length: 10, line: revision },
      },
    ],
    session: { id: 's1' },
    agents: [],
    skipped: [],
    sourceFiles: ['/tmp/s1/session.jsonl'],
    view: { maxString: 4096, budgetBytes: 12_000_000, withinBudget: true },
    summary: { turns: revision },
    bytes: 200,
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

describe('SessionWatcher', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    vi.useRealTimers()
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('filters unrelated sibling files, accepts target/WAL/subagent events, and maps delta traceId per follower', async () => {
    vi.useFakeTimers()
    const fw = fakeWatchFactory()
    let revision = 1
    let refreshes = 0
    const store: WatchableTraceStore = {
      watchedTarget: async (): Promise<WatchedTarget> => ({
        key: 'k1',
        targetPath: '/sessions/project/s1.jsonl',
        files: ['/sessions/project/s1.jsonl'],
        revision,
      }),
      isStale: async () => false,
      refresh: async traceId => {
        refreshes += 1
        const base = revision
        revision += 1
        return {
          update: { kind: 'append', revision, delta: sampleDelta(traceId, base, revision) },
          readMs: 10,
          watchedFiles: ['/sessions/project/s1.jsonl', '/sessions/project/s1/subagents/a.jsonl'],
        }
      },
    }

    const watcher = createSessionWatcher(store, {
      watch: fw.watch,
      debounceMs: 50,
      minCooldownMs: 100,
      throttleFactor: 4,
    })

    const handleCurrent = await watcher.follow('current')
    const handleHash = await watcher.follow('hash-k1')
    const eventsA: TraceFollowEvent[] = []
    const eventsB: TraceFollowEvent[] = []
    handleCurrent.onEvent(event => eventsA.push(event))
    handleHash.onEvent(event => eventsB.push(event))

    // Unrelated sibling session file in the same directory must not trigger a refresh.
    fw.trigger('/sessions/project', 'other-session.jsonl')
    await vi.advanceTimersByTimeAsync(200)
    expect(refreshes).toBe(0)

    // SQLite WAL sidecar of target file triggers refresh and maps delta.traceId to each follower.
    fw.trigger('/sessions/project', 's1.jsonl-wal')
    await vi.advanceTimersByTimeAsync(60)
    expect(refreshes).toBe(1)
    expect(eventsA).toHaveLength(1)
    expect(eventsB).toHaveLength(1)
    expect(eventsA[0]?.kind === 'append' ? eventsA[0].delta.traceId : undefined).toBe('current')
    expect(eventsB[0]?.kind === 'append' ? eventsB[0].delta.traceId : undefined).toBe('hash-k1')

    // Newly discovered subagent directory is now watched too.
    expect(fw.listeners.has('/sessions/project/s1/subagents')).toBe(true)

    // Releasing one follower keeps the watcher alive; releasing the last closes every watcher.
    handleCurrent.release()
    expect(fw.closed).toEqual([])
    handleHash.release()
    expect(fw.closed).toContain('/sessions/project')
    expect(fw.closed).toContain('/sessions/project/s1/subagents')
    watcher.close()
  })

  it('enforces single-flight coalescing and adaptive cooldown tied to lastReadMs', async () => {
    vi.useFakeTimers()
    const fw = fakeWatchFactory()
    let releaseFirst!: () => void
    let refreshes = 0
    const store: WatchableTraceStore = {
      watchedTarget: async () => ({
        key: 'k1',
        targetPath: '/sessions/s1.jsonl',
        files: ['/sessions/s1.jsonl'],
        revision: 1,
      }),
      isStale: async () => false,
      refresh: async traceId => {
        refreshes += 1
        if (refreshes === 1) {
          await new Promise<void>(resolve => {
            releaseFirst = resolve
          })
          return {
            update: { kind: 'append', revision: 2, delta: sampleDelta(traceId, 1, 2) },
            readMs: 200, // Adaptive cooldown = max(100, 200 * 4) = 800 ms.
            watchedFiles: ['/sessions/s1.jsonl'],
          }
        }
        return {
          update: { kind: 'unchanged', revision: 2 },
          readMs: 20,
          watchedFiles: ['/sessions/s1.jsonl'],
        }
      },
    }

    const watcher = createSessionWatcher(store, {
      watch: fw.watch,
      now: () => Date.now(),
      debounceMs: 50,
      minCooldownMs: 100,
      throttleFactor: 4,
    })

    const handle = await watcher.follow('t1')
    const events: TraceFollowEvent[] = []
    handle.onEvent(event => events.push(event))

    fw.trigger('/sessions', 's1.jsonl')
    await vi.advanceTimersByTimeAsync(50)
    expect(refreshes).toBe(1)

    // Burst changes arriving while refresh 1 is in flight coalesce into a single dirty flag.
    fw.trigger('/sessions', 's1.jsonl')
    fw.trigger('/sessions', 's1.jsonl')
    releaseFirst()
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toHaveLength(1)

    // Before the 800 ms adaptive cooldown elapses, the trailing refresh has not started yet.
    await vi.advanceTimersByTimeAsync(750)
    expect(refreshes).toBe(1)

    // Once the 800 ms cooldown completes, the coalesced dirty refresh runs once; unchanged emits nothing.
    await vi.advanceTimersByTimeAsync(60)
    expect(refreshes).toBe(2)
    expect(events).toHaveLength(1)

    watcher.close()
  })

  it('emits transient error, backs off, and recovers automatically without losing follow state', async () => {
    vi.useFakeTimers()
    const fw = fakeWatchFactory()
    let attempt = 0
    const store: WatchableTraceStore = {
      watchedTarget: async () => ({
        key: 'k1',
        targetPath: '/sessions/s1.jsonl',
        files: ['/sessions/s1.jsonl'],
        revision: 1,
      }),
      isStale: async () => false,
      refresh: async (): Promise<TraceRefreshResult> => {
        attempt += 1
        if (attempt === 1) {
          throw new Error('partial line at ~/s1.jsonl:4')
        }
        return {
          update: { kind: 'unchanged', revision: 1 },
          readMs: 10,
          watchedFiles: ['/sessions/s1.jsonl'],
        }
      },
    }

    const watcher = createSessionWatcher(store, {
      watch: fw.watch,
      now: () => Date.now(),
      debounceMs: 50,
      minCooldownMs: 100,
      errorBackoffMs: 400,
    })

    const handle = await watcher.follow('t1')
    const events: TraceFollowEvent[] = []
    handle.onEvent(event => events.push(event))

    fw.trigger('/sessions', 's1.jsonl')
    await vi.advanceTimersByTimeAsync(60)
    expect(events).toEqual([
      expect.objectContaining({ kind: 'error', revision: 1, reason: 'partial line at ~/s1.jsonl:4' }),
    ])

    // Backoff retry at 400 ms succeeds with `unchanged` and clears the error via `watching`.
    await vi.advanceTimersByTimeAsync(410)
    expect(events).toHaveLength(2)
    expect(events[1]).toMatchObject({ kind: 'watching', revision: 1 })
    watcher.close()
  })

  it('falls back to stat polling on EMFILE and detects real file appends and atomic rename rewrites', async () => {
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
    const fw = fakeWatchFactory()
    fw.setFailOn([dir])
    const pollWatcher = createSessionWatcher(core.store, {
      watch: fw.watch,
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
})
