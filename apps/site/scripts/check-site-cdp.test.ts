import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vite-plus/test'
import { click, scrollAway, waitForHydratedDocs, type CheckSiteCdp } from './check-site-cdp.mjs'

interface FakePageOptions {
  /** Where `window.scrollY` starts. */
  scrollY?: number
  /** `scrollHeight - innerHeight` of the page. */
  maxScroll?: number
  /** A smooth scroll in flight: each read of `scrollY` returns the position so far and moves it on by this much. */
  step?: number
  /** `scrollTo` does not stop the smooth scroll. */
  unstoppable?: boolean
  /** Once the read with this number is done, the page is at `to`, like an anchor scroll that lands late. */
  jump?: { afterRead: number; to: number }
  /** `scrollHeight - innerHeight` once the first instant scroll has run, for a page that shrinks and clamps. */
  maxScrollAfterFirstScroll?: number
  /** The heading `waitForHydratedDocs` looks for, prerendered or hydrated. */
  heading?: 'prerendered' | 'hydrated'
  /** The button `click` looks for, prerendered or hydrated. */
  button?: 'prerendered' | 'hydrated'
  pathname?: string
}

// A page whose scroll position is scripted. Every `Runtime.evaluate` runs against fresh copies of the globals the
// helpers read, so the real page-side expressions run unchanged.
function fakePage(options: FakePageOptions = {}) {
  const step = options.step ?? 0
  const state = {
    scrollY: options.scrollY ?? 0,
    maxScroll: options.maxScroll ?? 5107,
    reads: 0,
    scrolls: [] as { top: number; afterReads: number }[],
    clicks: 0,
    events: [] as string[],
  }
  let smoothScrollInFlight = step > 0
  let heading = options.heading
  let button = options.button
  const element = (hydrated: boolean) => {
    const node = {
      offsetParent: {},
      closest: () => null,
      tagName: 'BUTTON',
      hasAttribute: () => false,
      click: () => {
        state.clicks += 1
        state.events.push('click')
      },
    }
    return hydrated ? Object.assign(node, { __reactProps$1: {} }) : node
  }
  const document = {
    readyState: 'complete',
    documentElement: {
      get scrollHeight() {
        return state.maxScroll + 800
      },
    },
    getElementById: () => (heading ? element(heading === 'hydrated') : null),
    querySelectorAll: () => (button ? [element(button === 'hydrated')] : []),
    __reactContainer$1: { stateNode: { current: { child: {} } } },
  }
  const window = {
    get scrollY() {
      state.reads += 1
      const value = state.scrollY
      if (options.jump?.afterRead === state.reads) {
        state.scrollY = options.jump.to
      } else if (smoothScrollInFlight) {
        state.scrollY += step
      }
      return value
    },
    innerHeight: 800,
    scrollTo: ({ top }: { top: number }) => {
      state.scrolls.push({ top, afterReads: state.reads })
      state.scrollY = Math.min(top, state.maxScroll)
      if (state.scrolls.length === 1 && options.maxScrollAfterFirstScroll !== undefined) {
        state.maxScroll = options.maxScrollAfterFirstScroll
        state.scrollY = Math.min(state.scrollY, state.maxScroll)
      }
      if (!options.unstoppable) {
        smoothScrollInFlight = false
      }
    },
  }
  const cdp: CheckSiteCdp = {
    async send(method, params) {
      expect(method).toBe('Runtime.evaluate')
      const globals = {
        window,
        document,
        location: { pathname: options.pathname ?? '/estela/docs/guide/privacy/' },
        getComputedStyle: () => ({ visibility: 'visible' }),
      }
      const value: unknown = runInNewContext(params.expression, globals)
      return { result: { value } }
    },
  }
  return {
    cdp,
    state,
    hydrate() {
      heading = 'hydrated'
      button = 'hydrated'
      state.events.push('hydrate')
    },
  }
}

describe('scrollAway', () => {
  it('issues one instant scroll before accepting a position that is already at the target', async () => {
    const page = fakePage({ scrollY: 300 })
    await expect(scrollAway(page.cdp, 300, 'at target', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls).toEqual([{ top: 300, afterReads: 1 }])
  })

  it('does not accept a smooth scroll that is inside the old 20 px tolerance on its first sample', async () => {
    // The TOC step reaches scrollAway while the anchor scroll is still running; at 310 the first commit of #210
    // returned without any scroll.
    const page = fakePage({ scrollY: 310, step: 60 })
    await expect(scrollAway(page.cdp, 300, 'toc', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls[0]).toEqual({ top: 300, afterReads: 1 })
    expect(page.state.scrollY).toBe(300)
  })

  it('cancels a smooth scroll that is inside the 2 px band on its first sample and still moving', async () => {
    const page = fakePage({ scrollY: 301, step: 10 })
    await expect(scrollAway(page.cdp, 300, 'inside the band', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls[0]).toEqual({ top: 300, afterReads: 1 })
    expect(page.state.scrollY).toBe(300)
  })

  it('scrolls back after an anchor scroll that lands once the first instant scroll is done', async () => {
    const page = fakePage({ scrollY: 600, jump: { afterRead: 2, to: 340 } })
    await expect(scrollAway(page.cdp, 300, 'late anchor', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls).toEqual([
      { top: 300, afterReads: 1 },
      { top: 300, afterReads: 3 },
    ])
  })

  it('clamps the target to what the document can reach', async () => {
    const page = fakePage({ scrollY: 0, maxScroll: 1800 })
    await expect(scrollAway(page.cdp, 2300, 'short page', 1_000)).resolves.toBe(1800)
  })

  it('reports the last position when a scroll keeps moving the page', async () => {
    const page = fakePage({ scrollY: 800, step: 60, unstoppable: true })
    await expect(scrollAway(page.cdp, 300, 'never settles', 130)).rejects.toThrow(
      /^timed out waiting for never settles \(last scrollY \d+ of max 5107, target 300, [1-9]\d* instant scroll\(s\)\)$/,
    )
  })

  it('reports a target the document can no longer reach', async () => {
    const page = fakePage({ scrollY: 0, maxScrollAfterFirstScroll: 100 })
    await expect(scrollAway(page.cdp, 300, 'shrinking page', 130)).rejects.toThrow(
      /\(last scrollY 100 of max 100, target 300, [1-9]\d* instant scroll\(s\)\)$/,
    )
  })
})

describe('waitForHydratedDocs', () => {
  it('resolves once the heading of the page carries its React props', async () => {
    const page = fakePage({ heading: 'hydrated' })
    await expect(
      waitForHydratedDocs(page.cdp, '/estela/docs/guide/privacy/', 'atif', 'hydrated', 1_000),
    ).resolves.toBeUndefined()
  })

  it('keeps waiting while the heading is still prerendered HTML', async () => {
    const page = fakePage({ heading: 'prerendered' })
    await expect(
      waitForHydratedDocs(page.cdp, '/estela/docs/guide/privacy/', 'atif', 'prerendered heading', 120),
    ).rejects.toThrow('timed out waiting for prerendered heading')
  })

  it('keeps waiting while another page is showing', async () => {
    const page = fakePage({ heading: 'hydrated', pathname: '/estela/docs/guide/concepts/' })
    await expect(
      waitForHydratedDocs(page.cdp, '/estela/docs/guide/privacy/', 'atif', 'privacy page', 120),
    ).rejects.toThrow('timed out waiting for privacy page')
  })
})

describe('click', () => {
  it('shares the hydration marks: a prerendered button is clicked only once it has hydrated', async () => {
    const page = fakePage({ button: 'prerendered' })
    const clicking = click(page.cdp, 'button[lang="zh-CN"]')
    page.hydrate()
    await clicking
    expect(page.state.events).toEqual(['hydrate', 'click'])
  })
})
