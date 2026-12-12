// @vitest-environment happy-dom
import type { TraceEvent } from '@rivus/estela-schema'
import { createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { event, sample } from '../../../test/support/ledger-trace.ts'
import { createWorkspaceState } from '../model/workspace-state.ts'
import { Bottlenecks } from './panel.tsx'

let dispose: () => void

function mount(events: TraceEvent[]) {
  const trace = sample()
  const host = document.body.appendChild(document.createElement('div'))
  const [current, setEvents] = createSignal(events)
  dispose = render(() => {
    const state = createWorkspaceState(() => ({
      traceId: 'test',
      trace: { ...trace, events: current() },
      summary: {},
      event: async () => {
        throw new Error('Unexpected detail read')
      },
    }))
    return <Bottlenecks state={state} />
  }, host)
  return { host, setEvents }
}

afterEach(() => {
  dispose()
  document.body.replaceChildren()
})

describe('Bottlenecks', () => {
  it('clears stale actions on a replacement snapshot and distinguishes absent cost from recorded zero', () => {
    const { host, setEvents } = mount([
      event({ id: 'c', kind: 'tool_call', payload: { name: 'Send', callId: 'a' } }),
      event({ id: 'o', kind: 'tool_result', payload: { callId: 'a', output: '', isError: true } }),
      event({ id: 'r', kind: 'request', payload: { usage: { inputTokens: 0, outputTokens: 0 } } }),
    ])
    expect(host.textContent).toContain('$0.00')
    expect(host.textContent).toContain('0 B')
    setEvents([
      event({ id: 'c', kind: 'tool_call', payload: { name: 'Send', callId: 'b' } }),
      event({ id: 'r', kind: 'request', payload: { model: 'unpriced', usage: { inputTokens: 1, outputTokens: 2 } } }),
    ])
    expect(host.textContent).not.toContain('$')
    expect(host.textContent).toContain('No individual request could be priced.')
    expect(host.querySelector('tbody')?.querySelectorAll('button')).toHaveLength(1)
    setEvents([event({ id: 'only', kind: 'tool_result', payload: { callId: 'a', isError: true } })])
    expect(host.textContent).toContain('No tool calls recorded.')
    expect(host.textContent).toContain('Unpaired results (1) include 1 marked failed')
    expect(host.textContent).toContain('No individual requests recorded.')
  })

  it('shows the coverage of partial output and disables examples hidden by a reused event id', () => {
    const { host } = mount([
      event({ id: 'dupe', kind: 'tool_call', payload: { name: 'List', callId: '1' } }),
      event({ id: 'o', kind: 'tool_result', payload: { callId: '1', output: '树' } }),
      event({ id: 'dupe', kind: 'tool_call', payload: { name: 'List', callId: '2' } }),
      event({ id: 'o2', kind: 'tool_result', payload: { callId: '2' } }),
    ])
    expect(host.querySelector('th[scope=row] button')?.hasAttribute('disabled')).toBe(true)
    expect(host.querySelector('td[title]')?.getAttribute('title')).toBe('3 B from 1 of 2 paired results')
  })

  it('ranks all tools before drawing the first page and keeps untrusted names as isolated text', () => {
    const last = '<b>Check</b>\u202e'
    const tools = Array.from({ length: 27 }, (_, index) =>
      event({
        id: 'c' + index,
        kind: 'tool_call',
        payload: { name: index < 25 ? 'name-' + index : last, callId: 'id' + index },
      }),
    )
    const { host } = mount(tools)
    expect(host.querySelectorAll('tbody tr')).toHaveLength(25)
    expect(host.querySelector('tbody th')?.textContent).toBe('<b>Check</b><U+202E>')
    expect(host.querySelector('tbody b')).toBeNull()
    host.querySelector<HTMLButtonElement>('table + button')!.click()
    expect(host.querySelectorAll('tbody tr')).toHaveLength(26)
  })
})
