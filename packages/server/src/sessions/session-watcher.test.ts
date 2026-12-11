import type { TraceRefreshResult, TraceViewAppend, WatchedTarget } from '@rivus/estela-core'
import type { TraceFollowEvent } from '@rivus/estela-rpc'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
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

describe('SessionWatcher', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('filters unrelated siblings and SQLite -shm notifications, accepts -wal, and maps delta traceId per follower', async () => {
    vi.useFakeTimers()
    const fw = fakeWatchFactory()
    let revision = 1
    let refreshes = 0
    const store: WatchableTraceStore = {
      watchedTarget: async (): Promise<WatchedTarget> => ({
        key: 'k1',
        targetPath: '/sessions/project/s1.sqlite',
        files: ['/sessions/project/s1.sqlite'],
        unavailableLanes: [],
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
          watchedFiles: ['/sessions/project/s1.sqlite', '/sessions/project/s1/subagents/a.jsonl'],
          unavailableLanes: [],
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

    // Unrelated sibling file and SQLite `-shm` shared-memory touch must not trigger refreshes.
    fw.trigger('/sessions/project', 'other-session.sqlite')
    fw.trigger('/sessions/project', 's1.sqlite-shm')
    await vi.advanceTimersByTimeAsync(200)
    expect(refreshes).toBe(0)

    // SQLite WAL sidecar of target file triggers refresh and maps delta.traceId to each follower.
    fw.trigger('/sessions/project', 's1.sqlite-wal')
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
        unavailableLanes: [],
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
            unavailableLanes: [],
          }
        }
        return {
          update: { kind: 'unchanged', revision: 2 },
          readMs: 20,
          watchedFiles: ['/sessions/s1.jsonl'],
          unavailableLanes: [],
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

  it('emits reset when an unchanged refresh reports a higher revision after an intervening cold load', async () => {
    vi.useFakeTimers()
    const fw = fakeWatchFactory()
    const store: WatchableTraceStore = {
      watchedTarget: async () => ({
        key: 'k1',
        targetPath: '/sessions/s1.jsonl',
        files: ['/sessions/s1.jsonl'],
        unavailableLanes: [],
        revision: 1,
      }),
      isStale: async () => false,
      refresh: async (): Promise<TraceRefreshResult> => ({
        update: { kind: 'unchanged', revision: 2 },
        readMs: 10,
        watchedFiles: ['/sessions/s1.jsonl'],
        unavailableLanes: [],
      }),
    }

    const watcher = createSessionWatcher(store, { watch: fw.watch, debounceMs: 50, minCooldownMs: 50 })
    const handle = await watcher.follow('t1')
    const events: TraceFollowEvent[] = []
    handle.onEvent(event => events.push(event))

    fw.trigger('/sessions', 's1.jsonl')
    await vi.advanceTimersByTimeAsync(60)
    expect(events).toEqual([expect.objectContaining({ kind: 'reset', revision: 2 })])
    expect(handle.revision).toBe(2)
    watcher.close()
  })

  it('releases obsolete child directory watches and watches project dir only while child lanes are unavailable', async () => {
    vi.useFakeTimers()
    const fw = fakeWatchFactory()
    let step = 0
    const store: WatchableTraceStore = {
      watchedTarget: async () => ({
        key: 'k1',
        targetPath: '/sessions/proj/parent/session.jsonl',
        files: ['/sessions/proj/parent/session.jsonl', '/sessions/proj/old-child/session.jsonl'],
        unavailableLanes: ['new-child'],
        revision: 1,
      }),
      isStale: async () => false,
      refresh: async (): Promise<TraceRefreshResult> => {
        step += 1
        return {
          update: { kind: 'reset', revision: 1 + step },
          readMs: 10,
          watchedFiles: ['/sessions/proj/parent/session.jsonl', '/sessions/proj/new-child/session.jsonl'],
          unavailableLanes: [],
        }
      },
    }

    const watcher = createSessionWatcher(store, { watch: fw.watch, debounceMs: 30, minCooldownMs: 30 })
    await watcher.follow('t1')

    expect(fw.listeners.has('/sessions/proj/old-child')).toBe(true)
    expect(fw.listeners.has('/sessions/proj')).toBe(true)

    // Unrelated sibling in `/sessions/proj` must not trigger a refresh.
    fw.trigger('/sessions/proj', 'unrelated-session')
    await vi.advanceTimersByTimeAsync(60)
    expect(step).toBe(0)

    // Creating the unavailable child directory triggers refresh, swaps watches, and drops both obsolete watches.
    fw.trigger('/sessions/proj', 'new-child')
    await vi.advanceTimersByTimeAsync(60)
    expect(step).toBe(1)
    expect(fw.listeners.has('/sessions/proj/new-child')).toBe(true)
    expect(fw.listeners.has('/sessions/proj/old-child')).toBe(false)
    expect(fw.listeners.has('/sessions/proj')).toBe(false)
    expect(fw.closed).toContain('/sessions/proj/old-child')
    expect(fw.closed).toContain('/sessions/proj')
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
        unavailableLanes: [],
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
          unavailableLanes: [],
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
})
