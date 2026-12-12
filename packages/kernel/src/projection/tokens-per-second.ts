import type { EventOf } from '@rivus/estela-schema'

/**
 * Output tokens per second, by the rules of the kit's `tokensPerSecond` and `pairedTokensPerSecond`
 * (`@rivus/agent-kit/transcript/usage`), restated here rather than imported: the root lint rule lets the
 * kernel import only the kit's `/cost` entries at runtime, because the browser bundle and the `file://`
 * report must stay free of the kit's readers, and that module is the usage scanner built on them. A change
 * to the kit's rule changes this file in the same PR.
 */

/** An output count a rate can divide by a duration: finite and not negative. */
function usableOutputTokens(outputTokens: number | undefined): outputTokens is number {
  return outputTokens !== undefined && Number.isFinite(outputTokens) && outputTokens >= 0
}

/** A duration a rate can count tokens over: finite and above 0. */
export function usableDurationMs(durationMs: number | undefined): durationMs is number {
  return durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0
}

/** A computed output rate: finite and not negative. */
export function usableTokensPerSecond(rate: number | undefined): rate is number {
  return rate !== undefined && Number.isFinite(rate) && rate >= 0
}

/**
 * Output tokens per second of one model request: `outputTokens * 1000 / durationMs`, the output tokens
 * including reasoning. `undefined` unless the count is finite and not negative, the duration is finite and
 * above 0, and the resulting rate is finite, so a figure the log lacks or that overflows never turns into 0,
 * NaN or Infinity. The duration must be the request's own model time; a turn's or a session's wall clock,
 * tool time included, is not one.
 * @internal Exported for unit tests; production callers use `requestTokensPerSecond` and `pairedTokensPerSecond`.
 */
export function tokensPerSecond(outputTokens: number | undefined, durationMs: number | undefined): number | undefined {
  if (!usableOutputTokens(outputTokens) || !usableDurationMs(durationMs)) {
    return undefined
  }
  const rate = (outputTokens * 1000) / durationMs
  // Why: extreme sub-millisecond durations (e.g. 1e-308) or huge counts pass input checks yet overflow to
  // Infinity, which JSON.stringify turns into null and causes report.ts's summary schema to reject the report.
  return usableTokensPerSecond(rate) ? rate : undefined
}

/** Whether a `request` event is one whole model request; a `turn` or `session` aggregate is no request, and its duration never pairs. */
export function isWholeRequest(event: EventOf<'request'>): boolean {
  return event.payload.granularity !== 'turn' && event.payload.granularity !== 'session'
}

/** The rate of one `request` event; `undefined` for a `turn` or `session` aggregate or a request that lacks a usable figure. */
export function requestTokensPerSecond(event: EventOf<'request'>): number | undefined {
  if (!isWholeRequest(event)) {
    return undefined
  }
  return tokensPerSecond(event.payload.usage?.outputTokens, event.payload.durationMs)
}

/**
 * Output tokens per second over `requests`: the paired output tokens times 1000 over the paired
 * milliseconds, the rate of the summed work and not the mean of the requests' rates. A request pairs only
 * when it is one whole request and both its output count and its duration are usable; one lacking either
 * adds to neither sum, so a duration never counts tokens it did not produce and tokens never count a duration
 * that did not produce them. `undefined` when no request paired.
 */
export function pairedTokensPerSecond(requests: Iterable<EventOf<'request'>>): number | undefined {
  let outputTokens = 0
  let durationMs = 0
  for (const event of requests) {
    const output = event.payload.usage?.outputTokens
    const own = event.payload.durationMs
    if (isWholeRequest(event) && usableOutputTokens(output) && usableDurationMs(own)) {
      outputTokens += output
      durationMs += own
    }
  }
  return tokensPerSecond(outputTokens, durationMs)
}
