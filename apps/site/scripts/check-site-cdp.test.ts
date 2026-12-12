import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import {
  assertHeadingInViewport,
  click,
  scrollAway,
  startStaticServer,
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

describe('startStaticServer', () => {
  // Sixteen bytes that differ from start to end, so a slice of the file cannot pass for the whole file.
  const clip = Buffer.from(Array.from({ length: 16 }, (_, i) => 0xa0 + i))
  let distDir: string
  let server: Awaited<ReturnType<typeof startStaticServer>>
  const get = async (pathname: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`${server.origin}${pathname}`, { headers })
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    }
  }
  beforeAll(async () => {
    distDir = mkdtempSync(path.join(tmpdir(), 'estela-site-check-test-'))
    mkdirSync(path.join(distDir, 'media'))
    writeFileSync(path.join(distDir, 'media/clip.mp4'), clip)
    server = await startStaticServer(distDir, '/estela/')
  })
  afterAll(async () => {
    await new Promise<void>(resolve => server.server.close(() => resolve()))
    rmSync(distDir, { recursive: true, force: true })
  })

  it('answers an open byte range with 206, the video MIME type, and the range it served', async () => {
    const { status, headers, body } = await get('/estela/media/clip.mp4', { range: 'bytes=0-' })
    expect(status).toBe(206)
    expect(headers.get('content-type')).toBe('video/mp4')
    expect(headers.get('accept-ranges')).toBe('bytes')
    expect(headers.get('content-range')).toBe('bytes 0-15/16')
    expect(headers.get('content-length')).toBe('16')
    expect(body.equals(clip)).toBe(true)
  })

  it('sends only the bytes a closed or suffix range asks for', async () => {
    const middle = await get('/estela/media/clip.mp4', { range: 'bytes=4-7' })
    expect(middle.status).toBe(206)
    expect(middle.headers.get('content-range')).toBe('bytes 4-7/16')
    expect(middle.body.equals(clip.subarray(4, 8))).toBe(true)
    const suffix = await get('/estela/media/clip.mp4', { range: 'bytes=-4' })
    expect(suffix.status).toBe(206)
    expect(suffix.headers.get('content-range')).toBe('bytes 12-15/16')
    expect(suffix.body.equals(clip.subarray(12))).toBe(true)
  })

  it('rejects a range that starts past the end with 416 and the size of the file', async () => {
    const { status, headers, body } = await get('/estela/media/clip.mp4', { range: 'bytes=16-' })
    expect(status).toBe(416)
    expect(headers.get('content-range')).toBe('bytes */16')
    expect(body.length).toBe(0)
  })

  it('clamps a range to the end of the file and serves a suffix longer than the file from its start', async () => {
    const pastEnd = await get('/estela/media/clip.mp4', { range: 'bytes=10-99' })
    expect(pastEnd.status).toBe(206)
    expect(pastEnd.headers.get('content-range')).toBe('bytes 10-15/16')
    expect(pastEnd.body.equals(clip.subarray(10))).toBe(true)
    const longSuffix = await get('/estela/media/clip.mp4', { range: 'bytes=-100' })
    expect(longSuffix.status).toBe(206)
    expect(longSuffix.headers.get('content-range')).toBe('bytes 0-15/16')
    expect(longSuffix.body.equals(clip)).toBe(true)
  })

  it('rejects a reversed range and a zero suffix with 416', async () => {
    for (const range of ['bytes=5-3', 'bytes=-0']) {
      const { status, headers } = await get('/estela/media/clip.mp4', { range })
      expect(status).toBe(416)
      expect(headers.get('content-range')).toBe('bytes */16')
    }
  })

  it('rejects any range of an empty file with 416', async () => {
    writeFileSync(path.join(distDir, 'media/empty.mp4'), '')
    const { status, headers } = await get('/estela/media/empty.mp4', { range: 'bytes=0-' })
    expect(status).toBe(416)
    expect(headers.get('content-range')).toBe('bytes */0')
  })

  it('sends the whole file with the video MIME type when there is no Range header', async () => {
    const { status, headers, body } = await get('/estela/media/clip.mp4')
    expect(status).toBe(200)
    expect(headers.get('content-type')).toBe('video/mp4')
    expect(headers.get('accept-ranges')).toBe('bytes')
    expect(headers.get('content-range')).toBeNull()
    expect(body.equals(clip)).toBe(true)
  })

  it('sends the whole file for a Range header that is not one byte range', async () => {
    for (const range of ['bytes=0-1,4-5', 'items=0-1', 'bytes=-']) {
      const { status, body } = await get('/estela/media/clip.mp4', { range })
      expect(status).toBe(200)
      expect(body.equals(clip)).toBe(true)
    }
  })

  it('answers 404 outside the base path and for a missing file, whatever the Range header', async () => {
    const outside = await get('/media/clip.mp4', { range: 'bytes=0-' })
    expect(outside.status).toBe(404)
    expect(server.outOfBase).toEqual(['/media/clip.mp4'])
    const missing = await get('/estela/media/missing.mp4', { range: 'bytes=0-' })
    expect(missing.status).toBe(404)
  })
})
