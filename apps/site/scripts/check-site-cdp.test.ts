import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vite-plus/test'
import {
  assertHeadingInViewport,
  click,
  scrollAway,
  waitForHydratedDocs,
  type CheckSiteCdp,
} from './check-site-cdp.mjs'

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
  /** `scrollHeight - innerHeight` once the first scroll has run, for a page that shrinks and clamps. */
  maxScrollAfterFirstScroll?: number
  /** The heading the helpers look up by id, prerendered or hydrated. */
  heading?: 'prerendered' | 'hydrated'
  /** Top of that heading in the viewport. */
  headingTop?: number
  /** Whether the document carries React's root mark. */
  reactRoot?: boolean
  /** The button `click` looks for, prerendered or hydrated. */
  button?: 'prerendered' | 'hydrated'
  pathname?: string
}

// A page whose scroll position is scripted. Every `Runtime.evaluate` runs the helper's real page expression against
// these globals. Only an instant scroll lands at once and stops a smooth scroll; any other behavior animates.
function fakePage(options: FakePageOptions = {}) {
  const step = options.step ?? 0
  const state = {
    scrollY: options.scrollY ?? 0,
    maxScroll: options.maxScroll ?? 5107,
    reads: 0,
    scrolls: [] as { top: number; behavior: string | undefined; afterReads: number }[],
    clicks: 0,
    events: [] as string[],
  }
  // `to: undefined` moves on by `step` for good; a target moves towards it.
  let smoothScroll: { to: number | undefined } | null = step > 0 ? { to: undefined } : null
  let heading = options.heading
  let button = options.button
  const element = (hydrated: boolean) => {
    const node = {
      offsetParent: {},
      closest: () => null,
      tagName: 'BUTTON',
      hasAttribute: () => false,
      getBoundingClientRect: () => ({ top: options.headingTop ?? 184 }),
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
    ...(options.reactRoot === false ? {} : { __reactContainer$1: { stateNode: { current: { child: {} } } } }),
  }
  const window = {
    get scrollY() {
      state.reads += 1
      const value = state.scrollY
      if (options.jump?.afterRead === state.reads) {
        state.scrollY = options.jump.to
      } else if (smoothScroll) {
        const to = smoothScroll.to ?? value + step
        state.scrollY = Math.abs(to - value) <= step ? to : value + Math.sign(to - value) * step
      }
      return value
    },
    innerHeight: 800,
    scrollTo: ({ top, behavior }: { top: number; behavior?: string }) => {
      state.scrolls.push({ top, behavior, afterReads: state.reads })
      if (behavior === 'instant') {
        state.scrollY = Math.min(top, state.maxScroll)
        smoothScroll = null
      } else {
        smoothScroll = { to: Math.min(top, state.maxScroll) }
      }
      if (state.scrolls.length === 1 && options.maxScrollAfterFirstScroll !== undefined) {
        state.maxScroll = options.maxScrollAfterFirstScroll
        state.scrollY = Math.min(state.scrollY, state.maxScroll)
      }
      if (options.unstoppable && step > 0) {
        smoothScroll = { to: undefined }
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

const instantScroll = (top: number, afterReads: number) => ({ top, behavior: 'instant', afterReads })

describe('scrollAway', () => {
  it('issues one instant scroll before accepting a position that is already at the target', async () => {
    const page = fakePage({ scrollY: 300 })
    await expect(scrollAway(page.cdp, 300, 'at target', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls).toEqual([instantScroll(300, 1)])
  })

  it('does not accept a smooth scroll that is inside the old 20 px tolerance on its first sample', async () => {
    // The TOC step reaches scrollAway while the anchor scroll is still running; at 310 the first commit of #210
    // returned without any scroll.
    const page = fakePage({ scrollY: 310, step: 60 })
    await expect(scrollAway(page.cdp, 300, 'toc', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls[0]).toEqual(instantScroll(300, 1))
    expect(page.state.scrollY).toBe(300)
  })

  it('cancels a smooth scroll that is inside the 2 px band on its first sample and still moving', async () => {
    const page = fakePage({ scrollY: 301, step: 10 })
    await expect(scrollAway(page.cdp, 300, 'inside the band', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls[0]).toEqual(instantScroll(300, 1))
    expect(page.state.scrollY).toBe(300)
  })

  it('scrolls back, instantly, after an anchor scroll that lands once the first instant scroll is done', async () => {
    const page = fakePage({ scrollY: 600, jump: { afterRead: 2, to: 340 } })
    await expect(scrollAway(page.cdp, 300, 'late anchor', 1_000)).resolves.toBe(300)
    expect(page.state.scrolls).toEqual([instantScroll(300, 1), instantScroll(300, 3)])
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
    expect(page.state.scrolls.length).toBeGreaterThan(1)
    expect(page.state.scrolls.every(scroll => scroll.behavior === 'instant')).toBe(true)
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

  it('names a heading that is still prerendered HTML', async () => {
    const page = fakePage({ heading: 'prerendered' })
    await expect(
      waitForHydratedDocs(page.cdp, '/estela/docs/guide/privacy/', 'atif', 'prerendered heading', 120),
    ).rejects.toThrow('timed out waiting for prerendered heading (last state: element without React props)')
  })

  it('names another page that is still showing', async () => {
    const page = fakePage({ heading: 'hydrated', pathname: '/estela/docs/guide/concepts/' })
    await expect(
      waitForHydratedDocs(page.cdp, '/estela/docs/guide/privacy/', 'atif', 'privacy page', 120),
    ).rejects.toThrow('timed out waiting for privacy page (last state: another path: /estela/docs/guide/concepts/)')
  })

  it('names a document without the React root mark', async () => {
    const page = fakePage({ heading: 'hydrated', reactRoot: false })
    await expect(
      waitForHydratedDocs(page.cdp, '/estela/docs/guide/privacy/', 'atif', 'root mark', 120),
    ).rejects.toThrow('timed out waiting for root mark (last state: no React root on the document)')
  })
})

describe('assertHeadingInViewport', () => {
  it('resolves once the heading is inside the viewport of a scrolled page', async () => {
    const page = fakePage({ heading: 'hydrated', scrollY: 871, headingTop: 184 })
    await expect(assertHeadingInViewport(page.cdp, 'atif', 'direct', 1_000)).resolves.toBeUndefined()
  })

  it('keeps waiting while the heading is below the viewport', async () => {
    const page = fakePage({ heading: 'hydrated', scrollY: 871, headingTop: 1200 })
    await expect(assertHeadingInViewport(page.cdp, 'atif', 'direct', 120)).rejects.toThrow(
      'timed out waiting for direct heading #atif inside viewport',
    )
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
