// @vitest-environment happy-dom
import type { SessionSummary } from '@rivus/agent-kit/transcript'
import type { Trace } from '@rivus/estela-schema'
import type { LoadClient } from './load-session.ts'
import { createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { en } from '@/i18n/dictionary.en.ts'
import { TopBar } from '@/shell/top-bar.tsx'
import { sample } from '@/testsupport/ledger-trace.ts'
import { ErrorPanel } from './error-panel.tsx'
import { Inspector } from './inspector/inspector.tsx'
import { Workspace } from './workspace.tsx'
import { createWorkspaceState } from './workspace-state.ts'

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
      const state = createWorkspaceState({
        traceId: 't1',
        trace,
        summary,
        event: async () => {
          throw new Error('unexpected get-event')
        },
      })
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
