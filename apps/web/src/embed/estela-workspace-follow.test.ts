// @vitest-environment happy-dom
import type { TraceViewAppend, TraceViewResult } from '@rivus/estela-core'
import type { Trace } from '@rivus/estela-schema'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { sample } from '../../test/support/ledger-trace.ts'
import {
  defineEstelaWorkspace,
  ESTELA_WORKSPACE_TAG,
  NoLogError,
  type EstelaWorkspaceElement,
  type WorkspaceSource,
} from './index.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function viewResult(trace: Trace, traceId = 'trace-1', turns = 2, requests = 2): TraceViewResult {
  return {
    traceId,
    trace,
    summary: { turns, requests },
    bytes: 100,
    revision: 1,
  }
}

const mounted: EstelaWorkspaceElement[] = []

function mountElement(source: WorkspaceSource): EstelaWorkspaceElement {
  defineEstelaWorkspace()
  const el = document.createElement(ESTELA_WORKSPACE_TAG) as EstelaWorkspaceElement
  el.source = source
  document.body.appendChild(el)
  mounted.push(el)
  return el
}

afterEach(() => {
  for (const el of mounted.splice(0)) {
    el.remove()
  }
})

describe('<estela-workspace> live follow', () => {
  it('applies incremental refresh deltas and resets without remounting, and tears down subscribe on pause/disconnect', async () => {
    const base = sample()
    let emit: (() => void) | undefined
    let subscribes = 0
    let unsubscribes = 0
    let refreshMode: 'none' | 'append' | 'reset' = 'none'
    const eventCalls: string[] = []

    const source: WorkspaceSource = {
      open: async () => viewResult(base, 't-1'),
      refresh: async current => {
        if (refreshMode === 'none') {
          return undefined
        }
        if (refreshMode === 'append') {
          const delta: TraceViewAppend = {
            traceId: 't-2',
            baseRevision: current.revision ?? 1,
            revision: (current.revision ?? 1) + 1,
            events: [
              {
                id: 'r3',
                seq: base.events.length,
                ts: 9000,
                kind: 'request',
                payload: { model: 'claude-sonnet-4-6', usage: { inputTokens: 100, outputTokens: 20 } },
                source: { file: '0', offset: 0, length: 1, line: 99 },
              },
            ],
            session: base.session,
            agents: base.agents,
            skipped: base.skipped,
            sourceFiles: base.sourceFiles ?? [],
            view: base.view,
            summary: { turns: 2, requests: 3 },
            bytes: 130,
          }
          return delta
        }
        return viewResult({ ...base, session: { ...base.session, title: 'reset title' } }, 't-3', 3, 4)
      },
      event: async (traceId, id) => {
        eventCalls.push(`${traceId}:${id}`)
        const found = base.events[0]!
        return { ...found, id, original: { traceId } }
      },
      subscribe: onUpdate => {
        subscribes += 1
        emit = onUpdate
        return () => {
          unsubscribes += 1
          if (emit === onUpdate) {
            emit = undefined
          }
        }
      },
    }

    const el = mountElement(source)
    await tick()
    const shadow = el.shadowRoot!
    const ledger = shadow.querySelector('[data-testid="ledger"]')
    const toggle = shadow.querySelector<HTMLButtonElement>('[data-testid="follow-toggle"]')
    expect(ledger).not.toBeNull()
    expect(toggle).not.toBeNull()
    expect(toggle!.dataset.state).toBe('live')
    expect(subscribes).toBe(1)

    // Unchanged refresh keeps same DOM and no error.
    emit!()
    await tick()
    expect(shadow.querySelector('[data-testid="ledger"]')).toBe(ledger)

    // Append delta updates traceId and summary reactively without remounting.
    refreshMode = 'append'
    emit!()
    await tick()
    expect(shadow.querySelector('[data-testid="ledger"]')).toBe(ledger)
    expect(shadow.textContent).toContain('requests3')

    // Pause unsubscribes; Resume re-subscribes and triggers catch-up refresh.
    toggle!.click()
    expect(toggle!.dataset.state).toBe('paused')
    expect(unsubscribes).toBe(1)

    refreshMode = 'reset'
    toggle!.click()
    await tick()
    expect(toggle!.dataset.state).toBe('live')
    expect(subscribes).toBe(2)
    expect(shadow.textContent).toContain('requests4')

    // Disconnecting cleans up the active subscription.
    el.remove()
    expect(unsubscribes).toBe(2)
    expect(eventCalls).toEqual([])
  })

  it('recovers automatically from NoLogError when the first live update arrives', async () => {
    let hasLog = false
    let emit: (() => void) | undefined
    const source: WorkspaceSource = {
      open: async () => {
        if (!hasLog) {
          throw new NoLogError()
        }
        return viewResult(sample(), 't-first')
      },
      event: async () => {
        throw new Error('unexpected')
      },
      subscribe: onUpdate => {
        emit = onUpdate
        return () => {
          if (emit === onUpdate) {
            emit = undefined
          }
        }
      },
    }

    const el = mountElement(source)
    await tick()
    const shadow = el.shadowRoot!
    expect(shadow.querySelector('[data-testid="no-log"]')).not.toBeNull()
    expect(emit).toBeDefined()

    // Early signal before disk flush keeps no-log error visible without flashing.
    emit!()
    await tick()
    expect(shadow.querySelector('[data-testid="no-log"]')).not.toBeNull()

    // Once the log appears on disk, the next signal transitions straight to ready.
    hasLog = true
    emit!()
    await tick()
    await tick()
    expect(shadow.querySelector('[data-testid="no-log"]')).toBeNull()
    expect(shadow.querySelector('[data-testid="ledger"]')).not.toBeNull()
    expect(shadow.querySelector('[data-testid="follow-toggle"]')?.getAttribute('data-state')).toBe('live')
  })

  it('reconciles writes that landed during initial open() or NoLogError subscription setup', async () => {
    let stage: 'initial' | 'caught-up' = 'initial'
    const source: WorkspaceSource = {
      open: async () => {
        const result = viewResult(sample(), 't-1')
        stage = 'caught-up'
        return result
      },
      refresh: async current => {
        if (stage === 'caught-up' && current.traceId === 't-1') {
          return {
            traceId: 't-2',
            baseRevision: 1,
            revision: 2,
            events: [
              {
                id: 'r3',
                seq: 10,
                ts: 9000,
                kind: 'request',
                payload: { model: 'claude-sonnet-4-6', usage: { inputTokens: 100, outputTokens: 20 } },
                source: { file: '0', offset: 0, length: 1, line: 10 },
              },
            ],
            session: sample().session,
            agents: sample().agents,
            skipped: [],
            sourceFiles: ['s.jsonl'],
            view: { maxString: 4096, withinBudget: true },
            summary: { turns: 2, requests: 3 },
            bytes: 300,
          }
        }
        return undefined
      },
      event: async () => {
        throw new Error('unexpected')
      },
      subscribe: () => () => {},
    }

    const el = mountElement(source)
    await tick()
    await tick()
    expect(el.shadowRoot!.textContent).toContain('requests3')
  })
})
