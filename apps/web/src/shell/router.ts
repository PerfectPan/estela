import type { SessionContentHit } from '@rivus/estela-rpc'
import { createSignal, onCleanup } from 'solid-js'
import * as z from 'zod/mini'

type Route =
  | { name: 'browser'; problem?: 'invalid' | 'same' }
  | { name: 'workspace'; traceId: string; hit?: SessionContentHit }
  | { name: 'compare'; ids: [string, string] }

// Why: only catalog ids (traceIdOf) identify distinct sessions. In particular, "current" aliases another id.
const catalogId = z.string().check(z.regex(/^[0-9a-f]{24}$/))
const pair = z.tuple([catalogId, catalogId])

export function isCatalogId(id: string): boolean {
  return z.safeParse(catalogId, id).success
}

export function comparisonHash(a: string, b: string): string {
  return `#/compare/${a}/${b}`
}

/** @internal */
export function parseRoute(hash: string): Route {
  if (hash === '#/compare' || hash.startsWith('#/compare/')) {
    const ids = z.safeParse(pair, hash.split('/').slice(2)).data
    if (!ids || ids[0] === ids[1]) {
      return { name: 'browser', problem: ids ? 'same' : 'invalid' }
    }
    return { name: 'compare', ids }
  }
  const match = /^#\/s\/([^/?#]+)$/.exec(hash)
  if (!match?.[1]) {
    return { name: 'browser' }
  }
  try {
    return { name: 'workspace', traceId: decodeURIComponent(match[1]) }
  } catch {
    // A malformed escape (`#/s/%E0`) is not a session.
    return { name: 'browser' }
  }
}

export function useRouter() {
  const [route, setRoute] = createSignal<Route>(parseRoute(location.hash))
  // A search hit is for the next navigation only. It never goes into the URL or browser history.
  let pending: SessionContentHit | undefined
  function openSession(traceId: string, hit: SessionContentHit | undefined): void {
    pending = hit
    location.hash = `#/s/${encodeURIComponent(traceId)}`
  }
  const onHash = () => {
    const next = parseRoute(location.hash)
    if (next.name === 'workspace' && pending?.traceId === next.traceId) {
      next.hit = pending
    }
    pending = undefined
    setRoute(next)
  }
  window.addEventListener('hashchange', onHash)
  onCleanup(() => window.removeEventListener('hashchange', onHash))
  return { route, openSession }
}
