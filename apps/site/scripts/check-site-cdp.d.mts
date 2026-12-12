// What TypeScript imports from check-site-cdp.mjs; its other exports serve the .mjs check scripts only.
import type { Server } from 'node:http'

/** Serves `distDir` strictly under `base`, answering one `Range` header with 206 and recording the requested paths. */
export function startStaticServer(
  distDir: string,
  base: string,
): Promise<{
  server: Server
  origin: string
  requested: string[]
  outOfBase: string[]
  setJsDelayMs: (maxMs: number, minMs?: number) => void
}>

/** The client `createCdp` returns, reduced to the `Runtime.evaluate` call the helpers here make. */
export interface CheckSiteCdp {
  send(
    method: 'Runtime.evaluate',
    params: { expression: string; awaitPromise: boolean; returnByValue: boolean },
  ): Promise<{ exceptionDetails?: { exception?: { description?: string } }; result: { value: unknown } }>
}

/** Clicks the first visible matching element, waiting for React hydration on non-link controls. */
export function click(cdp: CheckSiteCdp, selector: string): Promise<void>

/** Waits for the docs page at `expectedPath` whose heading `headingId` has hydrated; a timeout names the state last seen. */
export function waitForHydratedDocs(
  cdp: CheckSiteCdp,
  expectedPath: string,
  headingId: string,
  label: string,
  timeoutMs?: number,
): Promise<void>

/** Waits until the heading `id` is inside the viewport on a page that has scrolled to it. */
export function assertHeadingInViewport(cdp: CheckSiteCdp, id: string, label: string, timeoutMs?: number): Promise<void>

/** Scrolls instantly to `min(maxY, max scroll)` and resolves with it once `scrollY` has stayed within 2 px of it for three polls. */
export function scrollAway(cdp: CheckSiteCdp, maxY: number, label: string, timeoutMs?: number): Promise<number>
