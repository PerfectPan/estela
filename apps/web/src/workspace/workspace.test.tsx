// @vitest-environment happy-dom
import type { SessionSummary } from '@rivus/agent-kit/transcript'
import type { ReportTrace, TraceViewAppend } from '@rivus/estela-core'
import type { SessionContentHit, TraceFollowEvent } from '@rivus/estela-rpc'
import type { Trace } from '@rivus/estela-schema'
import type { LoadClient } from './model/load-session.ts'
import { createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { en } from '@/i18n/dictionary.en.ts'
import { TopBar } from '@/shell/top-bar.tsx'
import { sample } from '../../test/support/ledger-trace.ts'
import { ErrorPanel } from './error-panel.tsx'
import { Inspector } from './inspector/inspector.tsx'
import { Workspace } from './workspace.tsx'
import { createWorkspaceState } from './model/workspace-state.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function fakeConnect(
  trace: Trace = sample(),
  options: { viewError?: string; lost?: boolean; summary?: SessionSummary } = {},
) {
  const client: LoadClient = {
    status: options.lost ? 'disconnected' : 'connected',
    onStatus: () => () => {},
    loadTrace: async () => ({ loadId: 'load-1', cached: false, totalBytes: 100 }),
    traceView: async () => {
      if (options.viewError) {
        throw new Error(options.viewError)
      }
      return { traceId: 't1', trace, summary: options.summary ?? { turns: 2, requests: 2 }, bytes: 100 }
    },
    event: async () => {
      throw new Error('unexpected get-event')
    },
    subscribe: () => ({
      cancel: () => {},
      async *[Symbol.asyncIterator]() {
        // No progress chunks needed for unit tests.
      },
    }),
  }
  return async () => client
}

let dispose: (() => void) | undefined

function mount(view: () => ReturnType<typeof Workspace>, into?: HTMLElement | ShadowRoot): HTMLElement | ShadowRoot {
  const host = into ?? document.body.appendChild(document.createElement('div'))
  dispose = render(view, host)
  return host
}

afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ''
})

describe('Navigation from a session search', () => {
  const hit: SessionContentHit = {
    traceId: 't1',
    kind: 'assistant',
    position: 8,
    ts: 8000,
    offset: 0,
    length: 1,
    before: '',
    match: 'found',
    after: '',
  }

  it('opens the matching subagent reply in its inspector', async () => {
    const root = mount(() => <Workspace traceId="t1" connect={fakeConnect()} hit={hit} />)
    await tick()
    expect(root.querySelector('[data-testid="inspector"]')?.textContent).toContain('found')
  })

  it('does not select another event at the same position after a rewrite', async () => {
    const root = mount(() => <Workspace traceId="t1" connect={fakeConnect()} hit={{ ...hit, length: 999 }} />)
    await tick()
    expect(root.textContent).toContain(en.workspace.matchUnavailable)
    expect(root.querySelector('[data-testid="inspector"]')?.textContent).toContain(en.inspector.empty)
  })
})

describe('Workspace shell split', () => {
  it('renders the ready view from a fake connect without DevFrame', async () => {
    const root = mount(() => <Workspace traceId="t1" connect={fakeConnect()} />)
    await tick()
    expect(root.querySelector('[data-testid="ledger"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="inspector"]')).not.toBeNull()
  })

  it('shows the connection-lost banner when lost turns true', async () => {
    const [lost, setLost] = createSignal(false)
    const root = mount(() => <Workspace traceId="t1" connect={fakeConnect()} lost={lost} />)
    await tick()
    expect(root.querySelector('[data-testid="connection-lost"]')).toBeNull()
    setLost(true)
    expect(root.querySelector('[data-testid="connection-lost"]')).not.toBeNull()
  })

  it('never shows the connection-lost banner when lost is omitted', async () => {
    const root = mount(() => <Workspace traceId="t1" connect={fakeConnect()} />)
    await tick()
    expect(root.querySelector('[data-testid="connection-lost"]')).toBeNull()
  })

  it('omits the export button when export is not passed and draws it when passed', async () => {
    const withoutExport = mount(() => <Workspace traceId="t1" connect={fakeConnect()} />)
    await tick()
    expect(withoutExport.querySelector('[data-testid="export-report"]')).toBeNull()
    dispose?.()

    const withExport = mount(() => (
      <Workspace
        traceId="t1"
        connect={fakeConnect()}
        export={
          <button type="button" data-testid="export-report">
            Export
          </button>
        }
      />
    ))
    await tick()
    expect(withExport.querySelector('[data-testid="export-report"]')).not.toBeNull()
  })

  it('focuses the ledger inside its own shadow root when Go to events is clicked or Ctrl+K is pressed', async () => {
    const host = document.body.appendChild(document.createElement('div'))
    const shadow = host.attachShadow({ mode: 'open' })
    mount(() => <Workspace traceId="t1" connect={fakeConnect()} embedded />, shadow)
    await tick()
    const jump = shadow.querySelector<HTMLButtonElement>('[data-testid="jump-to"]')
    const ledger = shadow.querySelector('[data-testid="ledger"]')
    expect(jump).not.toBeNull()
    expect(jump!.textContent).toContain('⌘K')
    expect(ledger).not.toBeNull()
    jump!.click()
    expect(shadow.activeElement).toBe(ledger)

    jump!.focus()
    expect(shadow.activeElement).toBe(jump)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
    expect(shadow.activeElement).toBe(ledger)

    // Typing inside a host input (such as a composer) must not be hijacked by ⌘K: the focus stays
    // and the host's own key handling still receives the event.
    const hostInput = document.body.appendChild(document.createElement('input'))
    hostInput.focus()
    const hostKey = new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true })
    hostInput.dispatchEvent(hostKey)
    expect(document.activeElement).toBe(hostInput)
    expect(hostKey.defaultPrevented).toBe(false)
  })
  it('labels the top bar button with what it does, draws no search icon, and focuses the ledger from it in page mode', async () => {
    const page = mount(() => <Workspace traceId="t1" connect={fakeConnect()} />)
    await tick()
    const buttons = [...page.querySelectorAll<HTMLButtonElement>('header button')]
    const jump = buttons.find(button => button.textContent.includes('Go to events'))
    expect(buttons.filter(button => button.textContent.includes('⌘K'))).toEqual([jump])
    expect(jump?.textContent).toContain('⌘K')
    expect(jump?.querySelector('svg')).toBeNull()
    jump!.click()
    expect(document.activeElement).toBe(page.querySelector('[data-testid="ledger"]'))
  })
  const mountInspector = (trace: Trace, summary: SessionSummary): ShadowRoot => {
    const host = document.body.appendChild(document.createElement('div'))
    const shadow = host.attachShadow({ mode: 'open' })
    mount(() => {
      const state = createWorkspaceState(() => ({
        traceId: 't1',
        trace,
        summary,
        event: async () => {
          throw new Error('unexpected get-event')
        },
      }))
      state.setSelectedKey('e:r1')
      return <Inspector state={state} start={0} />
    }, shadow)
    return shadow
  }

  it('moves inspector tab focus with arrow keys inside a shadow root', () => {
    const shadow = mountInspector(sample(), { turns: 2, requests: 2 })
    const tablist = shadow.querySelector<HTMLElement>('[role="tablist"]')
    expect(tablist).not.toBeNull()
    const tabs = [...shadow.querySelectorAll<HTMLElement>('[role="tab"]')]
    expect(tabs.length).toBeGreaterThan(1)
    tabs[0]!.focus()
    tablist!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true }))
    expect(shadow.activeElement).toBe(tabs[1])
  })

  it('draws the output speed (beta) in the header and the inspector meta row only when a request recorded its duration', async () => {
    // `r1` outputs 85 tokens over 2000 ms (42.5 tok/s); `r2` records no duration, so it has no rate.
    const rated = sample()
    const r1 = rated.events.find(event => event.id === 'r1')!
    if (r1.kind !== 'request') {
      throw new Error('r1 is a request')
    }
    r1.payload = { ...r1.payload, usage: { inputTokens: 100, outputTokens: 85 }, durationMs: 2000 }
    const root = mount(() => (
      <Workspace
        traceId="t1"
        connect={fakeConnect(rated, { summary: { turns: 2, requests: 2, tokensPerSecond: 42.5 } })}
      />
    ))
    await tick()
    const speed = root.querySelector('[data-testid="session-speed"]')
    expect(speed?.textContent).toBe(`${en.speed.label}42.5 tok/s`)
    expect(speed?.getAttribute('title')).toBe(en.speed.basis)
    dispose?.()

    const shadow = mountInspector(rated, { turns: 2, requests: 2, tokensPerSecond: 42.5 })
    const meta = [...shadow.querySelectorAll('span')].map(span => span.textContent)
    expect(meta).toContain('42.5 tok/s')
    expect(meta.indexOf('42.5 tok/s')).toBe(meta.indexOf('2s') + 1)
  })

  it('draws no speed at all for a session whose requests record no duration', async () => {
    const root = mount(() => (
      <Workspace traceId="t1" connect={fakeConnect(sample(), { summary: { turns: 2, requests: 2 } })} />
    ))
    await tick()
    expect(root.querySelector('[data-testid="session-speed"]')).toBeNull()
    expect(root.querySelector('[data-testid="ledger"]')).not.toBeNull()
    expect(root.textContent).not.toContain('tok/s')
    expect(root.textContent).not.toContain('output speed')
  })
})

describe('embedded mode', () => {
  it('Workspace omits TopBar and session h1 when embedded, keeping compact stats and Go to events, while page mode keeps TopBar', async () => {
    const embedded = mount(() => <Workspace traceId="t1" connect={fakeConnect()} embedded />)
    await tick()
    expect(embedded.querySelector('nav')).toBeNull()
    expect(embedded.querySelector('h1')).toBeNull()
    expect(embedded.querySelectorAll('a').length).toBe(0)
    expect(embedded.querySelector('[data-testid="theme-switch"]')).toBeNull()
    expect(embedded.querySelector('[data-testid="language-switch"]')).toBeNull()
    expect(embedded.querySelector('[data-testid="embedded-header"]')).not.toBeNull()
    expect(embedded.querySelector('[data-testid="jump-to"]')).not.toBeNull()
    dispose?.()

    const page = mount(() => <TopBar crumbs={['proj', 'title']} />)
    const links = [...page.querySelectorAll('a')]
    expect(links.length).toBe(2)
    expect(links.map(link => link.textContent)).toEqual(['Estela', 'Sessions'])
    expect(page.querySelector('[data-testid="theme-switch"]')).not.toBeNull()
    expect(page.querySelector('[data-testid="language-switch"]')).not.toBeNull()
  })

  it('ErrorPanel omits #/ links and avoids location.reload() when embedded', () => {
    const retry = vi.fn<() => void>()
    const errorRoot = mount(() => <ErrorPanel failure={{ reason: 'boom' }} onRetry={retry} embedded />)
    expect(errorRoot.querySelectorAll('a').length).toBe(0)
    const retryBtn = errorRoot.querySelector('button')
    expect(retryBtn).not.toBeNull()
    retryBtn?.click()
    expect(retry).toHaveBeenCalledTimes(1)
    dispose?.()

    const pageError = mount(() => <ErrorPanel failure={{ reason: 'boom' }} onRetry={retry} />)
    expect(pageError.querySelectorAll('a').length).toBe(1)
    dispose?.()

    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    try {
      const lostRoot = mount(() => (
        <ErrorPanel failure={{ reason: 'connection lost', lost: true }} onRetry={retry} embedded />
      ))
      expect(lostRoot.querySelector('[data-testid="connection-lost"]')).toBeNull()
      expect(lostRoot.querySelectorAll('a').length).toBe(0)
      const lostRetry = lostRoot.querySelector('button')
      expect(lostRetry).not.toBeNull()
      lostRetry?.click()
      expect(reload).not.toHaveBeenCalled()
      expect(retry).toHaveBeenCalledTimes(2)
      dispose?.()

      const pageLost = mount(() => <ErrorPanel failure={{ reason: 'connection lost', lost: true }} onRetry={retry} />)
      expect(pageLost.querySelector('[data-testid="connection-lost"]')).not.toBeNull()
    } finally {
      reload.mockRestore()
    }
  })
})

describe('live follow UI and inspector cache', () => {
  it('hides the follow button in static reports and toggles Live/Paused on live hosts without remounting', async () => {
    const report: ReportTrace = {
      trace: sample(),
      summary: { turns: 2, requests: 2 },
      events: [],
      total: sample().events.length,
      truncated: false,
    }
    const staticRoot = mount(() => <Workspace traceId="" report={report} />)
    await tick()
    expect(staticRoot.querySelector('[data-testid="follow-toggle"]')).toBeNull()
    dispose?.()

    let pushEvent: ((event: TraceFollowEvent) => void) | undefined
    let cancels = 0
    const base = sample()
    const liveClient: LoadClient = {
      status: 'connected',
      onStatus: () => () => {},
      loadTrace: async () => ({ loadId: 'l1', cached: true, totalBytes: 10 }),
      traceView: async () => ({
        traceId: 't1',
        trace: base,
        summary: { turns: 2, requests: 2 },
        bytes: 100,
        revision: 1,
      }),
      event: async () => {
        throw new Error('unexpected')
      },
      subscribe: () => ({
        cancel: () => {},
        async *[Symbol.asyncIterator]() {},
      }),
      followTrace: async () => ({ followId: 'f1', revision: 1 }),
      subscribeFollow: () => {
        const queue: TraceFollowEvent[] = []
        let wake: (() => void) | undefined
        let done = false
        pushEvent = event => {
          queue.push(event)
          wake?.()
          wake = undefined
        }
        return {
          cancel: () => {
            cancels += 1
            done = true
            wake?.()
          },
          async *[Symbol.asyncIterator]() {
            while (true) {
              if (queue.length > 0) {
                yield queue.shift()!
                continue
              }
              if (done) {
                return
              }
              await new Promise<void>(resolve => {
                wake = resolve
              })
            }
          },
        }
      },
    }

    const root = mount(() => <Workspace traceId="t1" connect={async () => liveClient} />)
    await tick()
    const toggle = root.querySelector<HTMLButtonElement>('[data-testid="follow-toggle"]')
    const ledger = root.querySelector('[data-testid="ledger"]')
    expect(toggle).not.toBeNull()
    expect(toggle!.dataset.state).toBe('live')
    expect(toggle!.getAttribute('aria-pressed')).toBe('true')

    // Click Requests filter, then push an append delta: SessionView must stay mounted (same ledger node)
    // and keep the active filter while showing the updated summary count.
    const requestsChip = [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(btn =>
      btn.textContent.includes('Requests'),
    )
    requestsChip!.click()
    expect(requestsChip!.getAttribute('aria-checked')).toBe('true')

    const delta: TraceViewAppend = {
      traceId: 't1',
      baseRevision: 1,
      revision: 2,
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
      bytes: 120,
    }
    pushEvent!({ kind: 'append', revision: 2, updatedAt: 1, delta })
    await tick()
    expect(root.querySelector('[data-testid="ledger"]')).toBe(ledger)
    expect(requestsChip!.getAttribute('aria-checked')).toBe('true')

    // Transient error updates button state without replacing workspace.
    pushEvent!({ kind: 'error', revision: 2, updatedAt: 2, reason: 'busy' })
    await tick()
    expect(toggle!.dataset.state).toBe('error')
    expect(root.querySelector('[data-testid="ledger"]')).toBe(ledger)

    // Clicking Pause switches to paused and cancels the follow stream.
    toggle!.click()
    expect(toggle!.dataset.state).toBe('paused')
    expect(toggle!.getAttribute('aria-pressed')).toBe('false')
    expect(cancels).toBe(1)
  })

  it('reuses Inspector cached events across unchanged revisions and invalidates when traceId or signature changes', async () => {
    const base = sample()
    const r1 = base.events.find(item => item.id === 'r1')!
    let calls = 0
    const makeSession = (traceId: string, trace: Trace) => ({
      traceId,
      trace,
      summary: { turns: 2, requests: 2 },
      event: async (id: string) => {
        calls += 1
        return { ...r1, id, original: { calls } }
      },
    })
    const [session, setSession] = createSignal(makeSession('t1', base))
    const host = document.body.appendChild(document.createElement('div'))
    mount(() => {
      const state = createWorkspaceState(session)
      state.setSelectedKey('e:r1')
      state.setTab('raw')
      return <Inspector state={state} start={0} />
    }, host)
    await tick()
    expect(calls).toBe(1)

    // Same traceId and identical r1 signature (append elsewhere) -> cache hit, no extra get-event.
    setSession(makeSession('t1', { ...base, events: [...base.events] }))
    await tick()
    expect(calls).toBe(1)

    // Changed line in r1's source signature -> invalidates and re-fetches.
    const moved = {
      ...base,
      events: base.events.map(item =>
        item.id === 'r1' ? { ...item, source: { ...item.source, line: item.source.line + 5 } } : item,
      ),
    }
    setSession(makeSession('t1', moved))
    await tick()
    expect(calls).toBe(2)

    // Changed traceId (dsh stamp rotation) -> invalidates cache and re-fetches.
    setSession(makeSession('t2', moved))
    await tick()
    expect(calls).toBe(3)
  })
})
