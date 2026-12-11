import type { SessionSummary } from '@rivus/agent-kit/transcript'
import type { Trace, TraceEvent } from '@rivus/estela-schema'
import { fitView, fold, summaryOf } from '@rivus/estela-kernel'
import { describe, expect, it } from 'vite-plus/test'
import { fingerprints } from '../store/source-check.ts'
import { diffTraceView, viewAppendSince, type DiffViewSnapshot, type TraceViewAppend } from './view-delta.ts'
import type { TraceViewResult } from '../store/types.ts'

export function applyTraceDelta(current: TraceViewResult, delta: TraceViewAppend): TraceViewResult {
  return {
    traceId: delta.traceId,
    trace: {
      ...current.trace,
      session: delta.session,
      agents: delta.agents,
      skipped: delta.skipped,
      sourceFiles: delta.sourceFiles,
      view: delta.view,
      events: [...current.trace.events, ...delta.events],
    },
    summary: delta.summary,
    bytes: delta.bytes,
    revision: delta.revision,
  }
}

function userEvent(id: string, seq: number, text: string, file = '/logs/a.jsonl'): TraceEvent {
  return {
    id,
    seq,
    ts: seq * 1000,
    kind: 'user',
    payload: { text },
    source: { file, offset: seq * 100, length: 50, line: seq + 1 },
    original: { id, seq, text },
  }
}

function makeTrace(events: TraceEvent[], extra: Partial<Trace> = {}): Trace {
  return {
    schema: 'estela',
    agent: 'claude',
    agentVersion: '1.0.0',
    session: { id: 's1', title: 'Initial' },
    capabilities: ['usage', 'compaction'],
    agents: [{ id: 'main' }],
    events,
    skipped: [],
    ...extra,
  }
}

function snapshotOf(
  trace: Trace,
  maxBytes?: number,
): { snap: DiffViewSnapshot; result: TraceViewResult; summary: SessionSummary } {
  const prints = fingerprints(trace)
  const view = fitView(trace, maxBytes === undefined ? undefined : { maxBytes })
  const summary = summaryOf(fold(trace))
  return {
    snap: { view, prints },
    summary,
    result: { traceId: 't1', trace: view.trace, summary, bytes: view.bytes, revision: 1 },
  }
}

describe('diffTraceView and applyTraceDelta', () => {
  it('returns append on a strict tail append and applies to the exact same TraceViewResult as fitView', () => {
    const e0 = userEvent('u1', 0, 'hello')
    const e1 = userEvent('u2', 1, 'world')
    const e2 = userEvent('u3', 2, 'from subagent', '/logs/sub/agent-1.jsonl')
    const prev = snapshotOf(makeTrace([e0]))
    const next = snapshotOf(
      makeTrace([e0, e1, e2], {
        session: { id: 's1', title: 'Updated title' },
        agents: [{ id: 'main' }, { id: 'sub-1', parentId: 'main' }],
      }),
    )

    const update = diffTraceView(prev.snap, next.snap, {
      traceId: 't1',
      baseRevision: 1,
      nextRevision: 2,
      summary: next.summary,
    })

    expect(update.kind).toBe('append')
    if (update.kind !== 'append') {
      throw new Error('expected append')
    }
    expect(update.delta.events.map(event => event.id)).toEqual(['u2', 'u3'])
    expect(update.delta.sourceFiles).toEqual(['/logs/a.jsonl', '/logs/sub/agent-1.jsonl'])

    const applied = applyTraceDelta(prev.result, update.delta)
    expect(applied).toEqual({ ...next.result, revision: 2 })
  })

  it('returns unchanged when events and metadata are identical', () => {
    const trace = makeTrace([userEvent('u1', 0, 'same')])
    const prev = snapshotOf(trace)
    const next = snapshotOf(trace)
    expect(
      diffTraceView(prev.snap, next.snap, {
        traceId: 't1',
        baseRevision: 3,
        nextRevision: 4,
        summary: next.summary,
      }),
    ).toEqual({ kind: 'unchanged', revision: 3 })
  })

  it('returns reset when session metadata changes without new events', () => {
    const e0 = userEvent('u1', 0, 'same')
    const prev = snapshotOf(makeTrace([e0], { session: { id: 's1', title: 'Before' } }))
    const next = snapshotOf(makeTrace([e0], { session: { id: 's1', title: 'After' } }))
    expect(
      diffTraceView(prev.snap, next.snap, {
        traceId: 't1',
        baseRevision: 1,
        nextRevision: 2,
        summary: next.summary,
      }),
    ).toEqual({ kind: 'reset', revision: 2 })
  })

  it('returns reset when a compaction retroactively sets shadowedBy on an earlier event', () => {
    const e0 = userEvent('u1', 0, 'hello')
    const e0Shadowed: TraceEvent = { ...e0, shadowedBy: 'c1' }
    const compaction: TraceEvent = {
      id: 'c1',
      seq: 1,
      ts: 2000,
      kind: 'compaction',
      payload: { preTokens: 1000, postTokens: 200 },
      source: { file: '/logs/a.jsonl', offset: 100, length: 50, line: 2 },
      original: { id: 'c1' },
    }
    const prev = snapshotOf(makeTrace([e0]))
    const next = snapshotOf(makeTrace([e0Shadowed, compaction]))
    expect(
      diffTraceView(prev.snap, next.snap, {
        traceId: 't1',
        baseRevision: 1,
        nextRevision: 2,
        summary: next.summary,
      }),
    ).toEqual({ kind: 'reset', revision: 2 })
  })

  it('returns reset when an earlier event is rewritten or truncated', () => {
    const prev = snapshotOf(makeTrace([userEvent('u1', 0, 'before'), userEvent('u2', 1, 'second')]))
    const rewritten = snapshotOf(
      makeTrace([userEvent('u1', 0, 'edited'), userEvent('u2', 1, 'second'), userEvent('u3', 2, 'new')]),
    )
    const truncated = snapshotOf(makeTrace([userEvent('u1', 0, 'before')]))

    expect(
      diffTraceView(prev.snap, rewritten.snap, {
        traceId: 't1',
        baseRevision: 1,
        nextRevision: 2,
        summary: rewritten.summary,
      }),
    ).toEqual({ kind: 'reset', revision: 2 })

    expect(
      diffTraceView(prev.snap, truncated.snap, {
        traceId: 't1',
        baseRevision: 1,
        nextRevision: 2,
        summary: truncated.summary,
      }),
    ).toEqual({ kind: 'reset', revision: 2 })
  })

  it('returns reset when fitView lowers maxString to stay within the view budget', () => {
    const e0 = userEvent('u1', 0, 'x'.repeat(2000))
    const e1 = userEvent('u2', 1, 'y'.repeat(2000))
    const prev = snapshotOf(makeTrace([e0]), 5000)
    const next = snapshotOf(makeTrace([e0, e1]), 4200)
    expect(prev.snap.view.trace.view?.maxString).toBeGreaterThan(next.snap.view.trace.view?.maxString ?? 0)
    expect(
      diffTraceView(prev.snap, next.snap, {
        traceId: 't1',
        baseRevision: 1,
        nextRevision: 2,
        summary: next.summary,
      }),
    ).toEqual({ kind: 'reset', revision: 2 })
  })

  it('returns reset when an append delta exceeds maxDeltaBytes or when prev is absent', () => {
    const e0 = userEvent('u1', 0, 'small')
    const e1 = userEvent('u2', 1, 'z'.repeat(2000))
    const prev = snapshotOf(makeTrace([e0]))
    const next = snapshotOf(makeTrace([e0, e1]))

    expect(
      diffTraceView(prev.snap, next.snap, {
        traceId: 't1',
        baseRevision: 1,
        nextRevision: 2,
        summary: next.summary,
        maxDeltaBytes: 512,
      }),
    ).toEqual({ kind: 'reset', revision: 2 })

    expect(
      diffTraceView(undefined, next.snap, {
        traceId: 't1',
        baseRevision: 0,
        nextRevision: 1,
        summary: next.summary,
      }),
    ).toEqual({ kind: 'reset', revision: 1 })
  })

  it('enforces the delta byte ceiling on zero-event stamp rotations in viewAppendSince', () => {
    const trace = makeTrace([userEvent('u1', 0, 'hello')])
    trace.session.tools = Array.from({ length: 200 }, (_, i) => `tool-${i}-${'x'.repeat(3000)}`)
    const snap = snapshotOf(trace)
    const delta = viewAppendSince(snap.snap, snap.snap, {
      traceId: 'stamp-2',
      baseRevision: 1,
      nextRevision: 2,
      summary: snap.summary,
    })
    expect(delta).toBeUndefined()
  })
})
