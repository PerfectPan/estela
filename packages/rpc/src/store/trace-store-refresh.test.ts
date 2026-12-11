import type { Trace } from '@rivus/estela-schema'
import { describe, expect, it } from 'vite-plus/test'
import { applyTraceDelta } from '../../test/support/apply-delta.ts'
import { deferred, fixture, HOME, redact, storeOf } from '../../test/support/store-fixture.ts'
import { LoadCancelledError, SnapshotChangedError, TraceStore } from './trace-store.ts'

describe('TraceStore live refresh and pin-safe cache', () => {
  it('returns monotonic revisions, emits append deltas on tail writes, and keeps unchanged refreshes as no-ops', async () => {
    const f = fixture()
    f.write('/logs/a.jsonl', [{ id: 'u1', kind: 'user', text: 'first' }])
    const { store } = storeOf({ fs: f.fs, parse: f.parse, redact })

    const initial = await store.view('a')
    expect(initial.revision).toBe(1)
    expect(await store.isStale('a')).toBe(false)

    // No change on disk: refresh reports unchanged and keeps revision 1.
    const noop = await store.refresh('a')
    expect(noop.update).toEqual({ kind: 'unchanged', revision: 1 })
    expect(noop.watchedFiles).toEqual(['/logs/a.jsonl'])

    // Append a second record: refresh emits an append delta matching the new full view.
    f.write('/logs/a.jsonl', [
      { id: 'u1', kind: 'user', text: 'first' },
      { id: 'u2', kind: 'user', text: `second at ${HOME}/repo` },
    ])
    expect(await store.isStale('a')).toBe(true)

    const refreshed = await store.refresh('a')
    expect(refreshed.update.kind).toBe('append')
    if (refreshed.update.kind !== 'append') {
      throw new Error('expected append')
    }
    expect(refreshed.update.delta.baseRevision).toBe(1)
    expect(refreshed.update.delta.revision).toBe(2)
    expect(refreshed.update.delta.events).toHaveLength(1)
    expect(refreshed.update.delta.events[0]!.payload).toEqual({ text: 'second at ~/repo' })

    const fullAfter = await store.view('a')
    expect(applyTraceDelta(initial, refreshed.update.delta)).toEqual(fullAfter)
    expect(await store.isStale('a')).toBe(false)
  })

  it('downgrades to reset when a duplicate unsafe id shifts an earlier alias', async () => {
    const f = fixture()
    const unsafeId = `${HOME}/event`
    f.write('/logs/a.jsonl', [{ id: unsafeId, kind: 'user', text: 'first' }])
    const { store } = storeOf({ fs: f.fs, parse: f.parse, redact })

    const initial = await store.view('a')
    expect(initial.trace.events[0]!.id).toBe('@e0')

    // Repeating the unsafe id moves its alias to `@e1`, changing event 0's shown id.
    f.write('/logs/a.jsonl', [
      { id: unsafeId, kind: 'user', text: 'first' },
      { id: unsafeId, kind: 'user', text: 'duplicate' },
    ])
    const refreshed = await store.refresh('a')
    expect(refreshed.update).toEqual({ kind: 'reset', revision: 2 })
    const fullAfter = await store.view('a')
    expect(fullAfter.revision).toBe(2)
    expect(fullAfter.trace.events[0]!.id).toBe('@e1')
  })

  it('preserves the cached snapshot and scrubs errors when a refresh fails mid-write', async () => {
    const f = fixture()
    f.write('/logs/a.jsonl', [{ id: 'u1', kind: 'user', text: 'good' }])
    let fail = false
    const store = new TraceStore({
      resolve: id => ({ key: id, target: { path: `/logs/${id}.jsonl` } }),
      fs: f.fs,
      redact,
      load: async session => {
        if (fail) {
          throw new Error(`parse error in ${HOME}/secret.jsonl:2`)
        }
        return { trace: f.parse(session.target.path), canonical: false }
      },
    })

    const before = await store.view('a')
    fail = true
    await expect(store.refresh('a')).rejects.toThrow('parse error in ~/secret.jsonl:2')
    const stillGood = await store.view('a')
    expect(stillGood).toEqual(before)
  })

  it('throws LoadCancelledError without modifying cache when refresh signal aborts', async () => {
    const f = fixture()
    f.write('/logs/a.jsonl', [{ id: 'u1', kind: 'user', text: 'good' }])
    const gate = deferred()
    let loads = 0
    const store = new TraceStore({
      resolve: id => ({ key: id, target: { path: `/logs/${id}.jsonl` } }),
      fs: f.fs,
      load: async (session, opts) => {
        loads += 1
        if (loads === 2) {
          await gate.promise
          opts.signal.throwIfAborted()
        }
        return { trace: f.parse(session.target.path), canonical: false }
      },
    })

    const before = await store.view('a')
    const controller = new AbortController()
    const refreshing = store.refresh('a', controller.signal)
    controller.abort()
    gate.resolve()
    await expect(refreshing).rejects.toBeInstanceOf(LoadCancelledError)
    expect(await store.view('a')).toEqual(before)
  })

  it('keeps a pinned withEvents entry alive when live refresh replaces it in TraceCache', async () => {
    const f = fixture()
    const make = (count: number): Trace => ({
      schema: 'estela',
      agent: 'dsh',
      session: { id: 's1' },
      capabilities: [],
      agents: [],
      events: Array.from({ length: count }, (_, seq) => ({
        id: `u${seq}`,
        seq,
        ts: seq * 1000,
        kind: 'user' as const,
        payload: { text: `msg-${seq}` },
        source: { file: '/logs/a.jsonl.zstd', offset: seq * 10, length: 10, line: seq + 1, codec: 'zstd' as const },
        original: { id: `u${seq}`, text: `msg-${seq}` },
      })),
      skipped: [],
    })
    f.write('/logs/a.jsonl.zstd', [{ id: 'u0', kind: 'user', text: 'msg-0' }])

    let currentCount = 1
    let reloadAborted = false
    const reloadGate = deferred()
    let reloadCalls = 0
    const store = new TraceStore({
      resolve: id => ({ key: id, target: { path: '/logs/a.jsonl.zstd' } }),
      fs: f.fs,
      load: async (_session, opts) => {
        reloadCalls += 1
        // Call 1: initial view; Call 2: refresh; Call 3: withEvents compressed reload.
        if (reloadCalls === 3) {
          opts.signal.addEventListener('abort', () => {
            reloadAborted = true
          })
          await reloadGate.promise
        }
        return { trace: make(currentCount), canonical: false }
      },
    })

    await store.view('a')
    const exportStarted = deferred()
    const exportDone = store.withEvents('a', async loaded => {
      exportStarted.resolve()
      // Wait for live refresh to replace the entry in TraceCache while export holds the pin.
      await new Promise(resolve => setTimeout(resolve, 10))
      return loaded.read(['u0'])
    })

    await exportStarted.promise
    currentCount = 2
    const refreshed = await store.refresh('a')
    expect(refreshed.update.kind).toBe('append')
    expect(reloadAborted).toBe(false)

    reloadGate.resolve()
    const exported = await exportDone
    expect(exported).toHaveLength(1)
    expect(exported[0]!.original).toEqual({ id: 'u0', text: 'msg-0' })
    // Detached entry's abort signal fires only after `withEvents` releases its last pin.
    expect(reloadAborted).toBe(true)

    const watched = await store.watchedTarget('a')
    expect(watched).toEqual({
      key: 'a',
      targetPath: '/logs/a.jsonl.zstd',
      agent: 'dsh',
      files: ['/logs/a.jsonl.zstd'],
      unavailableLanes: [],
      revision: 2,
    })
  })

  it('computes compact append deltas across stamp-keyed trace ids via viewSince and falls back to full view on rewrite or eviction', async () => {
    const f = fixture()
    f.write('/logs/s.jsonl', [{ id: 'u1', kind: 'user', text: 'first' }])
    const store = new TraceStore({
      resolve: id => ({ key: id, target: { path: '/logs/s.jsonl' } }),
      fs: f.fs,
      redact,
      load: async session => ({ trace: f.parse(session.target.path), canonical: false }),
    })

    const v1 = await store.view('stamp-1')
    expect(v1.trace.events.map(event => event.id)).toEqual(['u1'])

    // Identical events under a rotated stamp produce a 0-event delta carrying the new traceId.
    const sameDelta = await store.viewSince('stamp-1b', 'stamp-1')
    expect('baseRevision' in sameDelta).toBe(true)
    if ('baseRevision' in sameDelta) {
      expect(sameDelta.traceId).toBe('stamp-1b')
      expect(sameDelta.events).toEqual([])
    }

    // Tail append produces a 1-event append delta matching full view.
    f.write('/logs/s.jsonl', [
      { id: 'u1', kind: 'user', text: 'first' },
      { id: 'u2', kind: 'user', text: 'second' },
    ])
    const appendDelta = await store.viewSince('stamp-2', 'stamp-1')
    expect('baseRevision' in appendDelta).toBe(true)
    if ('baseRevision' in appendDelta) {
      expect(appendDelta.traceId).toBe('stamp-2')
      expect(appendDelta.events.map(event => event.id)).toEqual(['u2'])
      expect(applyTraceDelta(v1, appendDelta).trace.events.map(event => event.id)).toEqual(['u1', 'u2'])
    }

    // Prefix rewrite falls back to a full TraceViewResult.
    f.write('/logs/s.jsonl', [
      { id: 'u1', kind: 'user', text: 'rewritten' },
      { id: 'u2', kind: 'user', text: 'second' },
    ])
    const resetView = await store.viewSince('stamp-3', 'stamp-2')
    expect('trace' in resetView).toBe(true)
    if ('trace' in resetView) {
      expect(resetView.traceId).toBe('stamp-3')
      expect(resetView.trace.events[0]!.payload).toEqual({ text: 'rewritten' })
    }

    // Unknown or evicted sinceTraceId falls back cleanly to a full TraceViewResult.
    const evictedFallback = await store.viewSince('stamp-3', 'missing-stamp')
    expect('trace' in evictedFallback).toBe(true)
  })

  it('uses committed monotonic revisions across successive stamp-keyed viewSince calls', async () => {
    const f = fixture()
    f.write('/logs/s.jsonl', [{ id: 'u1', kind: 'user', text: 'one' }])
    const store = new TraceStore({
      resolve: id => ({ key: id, target: { path: '/logs/s.jsonl' } }),
      fs: f.fs,
      load: async session => ({ trace: f.parse(session.target.path), canonical: false }),
    })

    const v1 = await store.view('A')
    expect(v1.revision).toBe(1)

    f.write('/logs/s.jsonl', [
      { id: 'u1', kind: 'user', text: 'one' },
      { id: 'u2', kind: 'user', text: 'two' },
    ])
    const d1 = await store.viewSince('B', 'A')
    expect('baseRevision' in d1 && [d1.baseRevision, d1.revision]).toEqual([1, 2])

    f.write('/logs/s.jsonl', [
      { id: 'u1', kind: 'user', text: 'one' },
      { id: 'u2', kind: 'user', text: 'two' },
      { id: 'u3', kind: 'user', text: 'three' },
    ])
    const d2 = await store.viewSince('C', 'B')
    expect('baseRevision' in d2 && [d2.baseRevision, d2.revision]).toEqual([2, 3])
    expect((await store.view('C')).revision).toBe(3)
  })

  it('refreshes full event payload and emits reset on a same-length rewrite past the 4,096-char cap', async () => {
    const f = fixture()
    const prefix = 'p'.repeat(4200)
    f.write('/logs/a.jsonl', [{ id: 'u1', kind: 'user', text: `${prefix}AAA` }])
    const { store } = storeOf({ fs: f.fs, parse: f.parse })

    const before = await store.view('a')
    expect(before.revision).toBe(1)

    f.write('/logs/a.jsonl', [{ id: 'u1', kind: 'user', text: `${prefix}BBB` }])
    const refreshed = await store.refresh('a')
    expect(refreshed.update).toEqual({ kind: 'reset', revision: 2 })

    const detail = await store.event('a', 'u1', { revision: 2 })
    expect(detail.kind === 'user' && detail.payload.text).toBe(`${prefix}BBB`)
    expect((detail.original as { text: string }).text).toBe(`${prefix}BBB`)
    await expect(store.event('a', 'u1', { revision: 1 })).rejects.toBeInstanceOf(SnapshotChangedError)
  })

  it('does not let an older refresh overwrite a newer cold-loaded snapshot after eviction', async () => {
    const f = fixture()
    f.write('/logs/a.jsonl', [{ id: 'u1', kind: 'user', text: 'one' }])
    f.write('/logs/b.jsonl', [{ id: 'b1', kind: 'user', text: 'b' }])
    f.write('/logs/c.jsonl', [{ id: 'c1', kind: 'user', text: 'c' }])
    f.write('/logs/d.jsonl', [{ id: 'd1', kind: 'user', text: 'd' }])

    const slowRefresh = deferred()
    let aLoads = 0
    const store = new TraceStore({
      resolve: id => ({ key: id, target: { path: `/logs/${id}.jsonl` } }),
      fs: f.fs,
      load: async session => {
        if (session.key === 'a') {
          aLoads += 1
          if (aLoads === 2) {
            const staleSnapshot = f.parse(session.target.path)
            await slowRefresh.promise
            return { trace: staleSnapshot, canonical: false }
          }
        }
        return { trace: f.parse(session.target.path), canonical: false }
      },
    })

    await store.view('a')
    // Disk has 2 events when refresh starts.
    f.write('/logs/a.jsonl', [
      { id: 'u1', kind: 'user', text: 'one' },
      { id: 'u2', kind: 'user', text: 'two' },
    ])
    const refreshing = store.refresh('a')

    // Evict `a`, write a 3rd event, and cold-load `a` before the older refresh resolves.
    await store.view('b')
    await store.view('c')
    await store.view('d')
    f.write('/logs/a.jsonl', [
      { id: 'u1', kind: 'user', text: 'one' },
      { id: 'u2', kind: 'user', text: 'two' },
      { id: 'u3', kind: 'user', text: 'three' },
    ])
    const newer = await store.view('a')
    expect(newer.trace.events).toHaveLength(3)

    slowRefresh.resolve()
    await refreshing
    const after = await store.view('a')
    expect(after.trace.events).toHaveLength(3)
    expect(after.revision).toBeGreaterThanOrEqual(newer.revision!)
  })

  it('detects stale SQLite WAL writes and canonical file edits via isStale and validates expectFiles', async () => {
    const f = fixture()
    f.write('/logs/db.sqlite', [{ id: 'u1', kind: 'user', text: 'one' }])
    const store = new TraceStore({
      resolve: id =>
        id === 'canon'
          ? { key: 'canon', target: { path: '/logs/canon.json' } }
          : { key: 'db', target: { path: '/logs/db.sqlite' } },
      fs: f.fs,
      load: async session => {
        if (session.key === 'canon') {
          return { trace: f.parse('/logs/canon.json'), canonical: true }
        }
        return { trace: f.parse('/logs/db.sqlite'), canonical: false }
      },
    })

    await store.view('db')
    expect(await store.isStale('db')).toBe(false)
    // WAL creation while db file itself is untouched makes the snapshot stale.
    f.write('/logs/db.sqlite-wal', [{ id: 'wal', kind: 'user', text: 'wal' }])
    expect(await store.isStale('db')).toBe(true)

    f.write('/logs/canon.json', [{ id: 'c1', kind: 'user', text: 'canon-1' }])
    await store.view('canon')
    expect(await store.isStale('canon')).toBe(false)
    f.write('/logs/canon.json', [{ id: 'c1', kind: 'user', text: 'canon-1-longer' }])
    expect(await store.isStale('canon')).toBe(true)

    // Secondary `expectFiles` stamp mismatch rejects cold load with `SnapshotChangedError`.
    f.write('/logs/parent.jsonl', [{ id: 'p1', kind: 'user', text: 'parent' }])
    f.write('/logs/child.jsonl', [{ id: 'ch1', kind: 'user', text: 'child-v1' }])
    const parentStat = (await f.fs.stat('/logs/parent.jsonl'))!
    const childStat = (await f.fs.stat('/logs/child.jsonl'))!
    f.write('/logs/child.jsonl', [{ id: 'ch1', kind: 'user', text: 'child-v2-changed' }])
    const stampedStore = new TraceStore({
      resolve: () => ({
        key: 'composite',
        target: { path: '/logs/parent.jsonl' },
        expect: { size: parentStat.size, mtimeMs: parentStat.mtimeMs },
        expectFiles: [{ path: '/logs/child.jsonl', stamp: { size: childStat.size, mtimeMs: childStat.mtimeMs } }],
      }),
      fs: f.fs,
      load: async session => ({ trace: f.parse(session.target.path), canonical: false }),
    })
    await expect(stampedStore.view('composite')).rejects.toBeInstanceOf(SnapshotChangedError)
  })
})
