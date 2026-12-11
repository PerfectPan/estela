// @vitest-environment happy-dom
import type { Trace, TraceEvent } from '@rivus/estela-schema'
import { createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createWorkspaceState } from '../model/workspace-state.ts'
import type { LoadedSession } from '../model/load-session.ts'
import { Inspector } from './inspector.tsx'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function userEvent(id: string, text: string): TraceEvent {
  return {
    id,
    seq: 0,
    ts: 1000,
    kind: 'user',
    payload: { text },
    source: { file: '0', offset: 0, length: 50, line: 1 },
  }
}

describe('Inspector live-follow caching and event id handling', () => {
  let dispose: (() => void) | undefined

  afterEach(() => {
    dispose?.()
    dispose = undefined
    document.body.innerHTML = ''
  })

  it('invalidates cached Raw details on a same-length reset and preserves recorded ids containing U+001F', async () => {
    const weirdId = 'rec\x1fwith\x1fsep'
    const baseTrace: Trace = {
      schema: 'estela',
      agent: 'claude',
      session: { id: 's1' },
      capabilities: [],
      agents: [],
      events: [userEvent(weirdId, 'same-length-1')],
      sourceFiles: ['s.jsonl'],
      skipped: [],
    }
    const fetchedIds: string[] = []
    let version = 1
    const makeSession = (resetGen: number): LoadedSession => ({
      traceId: 't1',
      trace: baseTrace,
      summary: { turns: 1 },
      resetGen,
      event: async id => {
        fetchedIds.push(id)
        return { ...userEvent(id, `same-length-${version}`), original: { version } }
      },
    })

    const host = document.createElement('div')
    document.body.append(host)
    const [session, setSession] = createSignal(makeSession(1))
    let stateRef!: ReturnType<typeof createWorkspaceState>
    dispose = render(() => {
      const state = createWorkspaceState(session)
      stateRef = state
      state.setSelectedKey(`e:${weirdId}`)
      state.setTab('raw')
      return <Inspector state={state} start={0} />
    }, host)

    await tick()
    expect(fetchedIds).toEqual([weirdId])
    expect(host.textContent).toContain('"version": 1')

    // Verified tail append (same resetGen) reuses cached Raw without re-fetching.
    setSession({ ...makeSession(1), trace: { ...baseTrace, events: [...baseTrace.events, userEvent('e2', 'next')] } })
    await tick()
    expect(fetchedIds).toEqual([weirdId])

    // Same-length rewrite reset (resetGen incremented) invalidates cache and fetches updated Raw.
    version = 2
    setSession(makeSession(2))
    await tick()
    expect(fetchedIds).toEqual([weirdId, weirdId])
    expect(host.textContent).toContain('"version": 2')
    expect(stateRef.selectedEventId()).toBe(weirdId)
  })
})
