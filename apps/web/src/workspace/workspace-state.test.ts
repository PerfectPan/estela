import type { LoadedSession } from './load-session.ts'
import { createRoot, createSignal } from 'solid-js'
import { describe, expect, it } from 'vite-plus/test'
import { sample } from '@/testsupport/ledger-trace.ts'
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
})
