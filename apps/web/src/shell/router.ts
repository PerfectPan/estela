import type { SessionContentHit } from '@rivus/estela-rpc'
import { createSignal, onCleanup } from 'solid-js'

type Route = { name: 'browser' } | { name: 'workspace'; traceId: string; hit?: SessionContentHit }

function parseRoute(hash: string): Route {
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
