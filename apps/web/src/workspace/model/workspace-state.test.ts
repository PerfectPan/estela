import type { Trace } from '@rivus/estela-schema'
import type { LoadedSession } from './load-session.ts'
import { createRoot, createSignal } from 'solid-js'
import { describe, expect, it } from 'vite-plus/test'
import { event, sample } from '../../../test/support/ledger-trace.ts'
import { createWorkspaceState, type WorkspaceState } from './workspace-state.ts'

function sessionOf(trace = sample(), summary = {}, traceId = 't'): LoadedSession {
  return {
    traceId,
    trace,
    summary,
    event: async () => {
      throw new Error('unexpected get-event')
    },
  }
}

function withState(run: (state: WorkspaceState, setSession: (next: LoadedSession) => void) => void): void {
  createRoot(dispose => {
    const [session, setSession] = createSignal(sessionOf())
    const state = createWorkspaceState(session)
    try {
      run(state, setSession)
    } finally {
      dispose()
    }
  })
}

describe('setLayout', () => {
  it('moves a subagent selection to its lane header under Requests and back to the subagent row', () => {
    withState(state => {
      state.setFilter('requests')
      state.setSelectedKey('s:t0:sub')
      state.setLayout('lanes')
      // Requests hides the spawn call, the subagent row's place in Agents, so its lane header holds it.
      expect(state.selectedKey()).toBe('l:sub')
      state.setLayout('turns')
      expect(state.selectedKey()).toBe('s:t0:sub')
    })
  })

  it('selects the spawn call for a subagent lane header and nothing for the main one', () => {
    withState(state => {
      state.setLayout('lanes')
      state.setSelectedKey('l:sub')
      state.setLayout('turns')
      expect(state.selectedKey()).toBe('s:t0:sub')
      state.setLayout('lanes')
      expect(state.selectedKey()).toBe('e:spawn')
      state.setSelectedKey('l:main')
      state.setLayout('turns')
      expect(state.selectedKey()).toBeUndefined()
    })
  })
})

describe('find in session', () => {
  it('reveals results through collapsed turns, hooks and both subagent layouts, keeping filters that pass', () => {
    withState(state => {
      const { search } = state
      state.toggleTurn('t0')
      state.setFilter('tools')
      state.setRange({ from: 10000, to: 12000 })
      search.setQuery('found')
      expect(search.matches().map(hit => hit.event.id)).toEqual(['s2'])
      expect(state.selectedKey()).toBeUndefined()
      expect(state.filter()).toBe('tools')
      expect(state.range()).toBeDefined()
      search.jump(1)
      expect(state.selectedKey()).toBe('e:s2')
      expect(state.collapsed().has('t0')).toBe(false)
      expect(state.expanded().has('s:t0:sub')).toBe(true)
      expect(state.filter()).toBe('all')
      expect(state.range()).toBeUndefined()
      expect(state.rows().some(row => row.key === 'e:s2')).toBe(true)

      state.setLayout('lanes')
      state.toggleLane('sub')
      search.jump(-1)
      expect(state.rows().some(row => row.key === 'e:s2')).toBe(true)
      expect(state.revealCount()).toBe(2)
      state.toggleLane('main')
      search.setQuery('hook_success')
      search.jump(-1)
      expect(state.selectedKey()).toBe('e:h2')
      expect(state.rows().some(row => row.key === 'e:h2')).toBe(true)
      state.setFilter('failures')
      state.setRange({ from: 1000, to: 3000 })
      search.setQuery('bash')
      search.jump(1)
      expect(state.selectedKey()).toBe('e:c1')
      expect(state.filter()).toBe('failures')
      expect(state.range()).toEqual({ from: 1000, to: 3000 })
    })
  })

  it('counts events once, distinguishes both sides of a row and wraps through an orphan result', () => {
    withState((state, setSession) => {
      const trace = sample()
      trace.events = [
        event({ id: 'call', kind: 'tool_call', payload: { name: 'Log', callId: 'c', args: 'log log' } }),
        event({ id: 'out', kind: 'tool_result', payload: { callId: 'c', output: ['Log 1', 'Log 2'] } }),
        event({ id: 'orphan', kind: 'tool_result', payload: { callId: 'd', output: 'Log 3' } }),
      ]
      setSession(sessionOf(trace))
      const { search } = state
      state.setTab('raw')
      search.setQuery('LOG')
      expect(search.matches()).toHaveLength(3)
      expect(search.index()).toBe(-1)
      const jump = (step: 1 | -1) => {
        search.jump(step)
        return [search.index(), state.selectedKey(), state.tab()]
      }
      expect(jump(1)).toEqual([0, 'e:call', 'input'])
      const callTime = trace.events[0]!.ts
      state.setRange({ from: callTime, to: callTime })
      expect(jump(1)).toEqual([1, 'e:call', 'output'])
      expect(state.range()).toBeUndefined()
      expect(jump(1)).toEqual([2, 'e:orphan', 'output'])
      expect(jump(1)).toEqual([0, 'e:call', 'input'])
      expect(jump(-1)).toEqual([2, 'e:orphan', 'output'])
      search.setQuery('absent')
      expect(jump(1)).toEqual([-1, 'e:orphan', 'output'])
      search.setQuery('')
      expect(search.current()).toBeUndefined()
      expect(state.revealCount()).toBe(5)
    })
  })

  it('adds matches without jumping, drops obsolete ids and rebuilds after a same-length reset', () => {
    withState((state, setSession) => {
      const trace = sample()
      const { search } = state
      setSession({ ...sessionOf(trace), resetGen: 1 })
      search.setQuery('found')
      search.jump(1)
      state.setTab('model')
      const after = [...trace.events, event({ id: 'new', kind: 'assistant', payload: { text: 'Found more' } })]
      setSession({ ...sessionOf({ ...trace, events: after }), resetGen: 1 })
      expect(search.matches().map(hit => hit.event.id)).toEqual(['s2', 'new'])
      expect(search.index()).toBe(0)
      expect(state.revealCount()).toBe(1)
      expect(state.selectedKey()).toBe('e:s2')
      expect(state.tab()).toBe('model')
      const rewritten = after.map(item =>
        item.id === 's2' ? event({ id: 's2', kind: 'assistant', payload: { text: 'replacement' } }) : item,
      )
      setSession({ ...sessionOf({ ...trace, events: rewritten }), resetGen: 2 })
      expect(search.matches().map(hit => hit.event.id)).toEqual(['new'])
      expect(search.index()).toBe(-1)
      search.jump(1)
      expect(state.selectedKey()).toBe('e:new')
    })
  })
})

describe('reactive session updates', () => {
  it('recomputes derived model, rows, failures, and timeline while preserving UI state across updates', () => {
    withState((state, setSession) => {
      state.setFilter('requests')
      state.setLayout('lanes')
      state.setDim(true)
      state.toggleLane('sub')
      state.setRange({ from: 1000, to: 10_000 })
      state.setSelectedKey('e:r1')
      state.setTab('compare')
      state.compareWith('r2')

      const base = sample()
      const updated = {
        ...base,
        events: [
          ...base.events,
          {
            id: 'r3',
            seq: base.events.length,
            ts: 9000,
            kind: 'request' as const,
            payload: { model: 'claude-sonnet-4-6', usage: { inputTokens: 300, outputTokens: 50 } },
            source: { file: '0', offset: 0, length: 1, line: 99 },
          },
        ],
      }
      setSession(sessionOf(updated, { failedTools: 2 }))

      expect(state.model().byId.has('r3')).toBe(true)
      expect(state.rows().some(row => row.key === 'e:r3')).toBe(true)
      expect(state.failures()).toBe(2)
      expect(state.timeline().end).toBeGreaterThanOrEqual(9000)
      expect(state.filter()).toBe('requests')
      expect(state.layout()).toBe('lanes')
      expect(state.dim()).toBe(true)
      expect(state.collapsed().has('l:sub')).toBe(true)
      expect(state.range()).toEqual({ from: 1000, to: 10_000 })
      expect(state.selectedKey()).toBe('e:r1')
      expect(state.tab()).toBe('compare')
      expect(state.comparePick()).toBe('r2')
    })
  })

  it('clears selectedKey only when a reset removes that key from the model', () => {
    withState((state, setSession) => {
      state.setSelectedKey('e:r2')
      const base = sample()
      setSession(sessionOf({ ...base, events: base.events.filter(event => event.id !== 'r2') }))
      expect(state.selectedKey()).toBeUndefined()
    })
  })

  it('remaps or clears a positional @e alias when a reset inserts or rewrites events ahead of it', () => {
    const aliasedEvent = (id: string, seq: number, ts: number, offset: number, text: string) => ({
      id,
      seq,
      ts,
      kind: 'user' as const,
      payload: { text },
      source: { file: '0', offset, length: 20, line: seq + 1 },
    })
    const traceV1: Trace = {
      schema: 'estela',
      agent: 'claude',
      session: { id: 's1' },
      capabilities: [],
      agents: [],
      sourceFiles: ['s.jsonl'],
      events: [aliasedEvent('@e0', 0, 1000, 0, 'original')],
      skipped: [],
    }
    const traceShifted: Trace = {
      ...traceV1,
      events: [aliasedEvent('@e0', 0, 500, 100, 'inserted-ahead'), aliasedEvent('@e1', 1, 1000, 0, 'original')],
    }
    const traceRewritten: Trace = {
      ...traceV1,
      events: [traceShifted.events[0]!, aliasedEvent('@e1', 1, 1000, 0, 'different original')],
    }

    createRoot(dispose => {
      try {
        const [session, setSession] = createSignal<LoadedSession>({ ...sessionOf(traceV1), resetGen: 1 })
        const state = createWorkspaceState(session)
        state.search.setQuery('original')
        state.search.jump(1)
        expect(state.selectedKey()).toBe('e:@e0')

        // Inserting a new unsafe-ID event ahead of `@e0` shifts the original to `@e1` -> remaps cleanly.
        setSession({ ...sessionOf(traceShifted), resetGen: 2 })
        expect(state.selectedKey()).toBe('e:@e1')
        expect(state.search.current()?.event.id).toBe('@e1')

        // Replacing the record entirely clears the alias selection instead of jumping to another event.
        setSession({ ...sessionOf(traceRewritten), resetGen: 3 })
        expect(state.selectedKey()).toBeUndefined()
        expect(state.search.matches()).toHaveLength(1)
        expect(state.search.current()).toBeUndefined()
      } finally {
        dispose()
      }
    })
  })
})
