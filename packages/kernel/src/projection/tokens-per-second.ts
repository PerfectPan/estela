import type { EventOf } from "../schema/index.ts";

// Mirrors `@rivus/agent-kit/transcript/usage` without importing it at runtime (kernel stays free of kit readers).
const usableOutputTokens = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v) && v >= 0;
export const usableDurationMs = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v) && v > 0;
export const usableTokensPerSecond = (v: number | undefined): v is number =>
  v !== undefined && Number.isFinite(v) && v >= 0;

/** @internal */
export function tokensPerSecond(outputTokens: number | undefined, durationMs: number | undefined): number | undefined {
  if (!usableOutputTokens(outputTokens) || !usableDurationMs(durationMs)) {
    return undefined;
  }
  const rate = (outputTokens * 1000) / durationMs;
  // Why: tiny durations can overflow to Infinity, which JSON serializes as null and breaks schema validation.
  return usableTokensPerSecond(rate) ? rate : undefined;
}

export const isWholeRequest = (event: EventOf<"request">): boolean =>
  event.payload.granularity !== "turn" && event.payload.granularity !== "session";

export const requestTokensPerSecond = (event: EventOf<"request">): number | undefined =>
  isWholeRequest(event) ? tokensPerSecond(event.payload.usage?.outputTokens, event.payload.durationMs) : undefined;

export function pairedTokensPerSecond(requests: Iterable<EventOf<"request">>): number | undefined {
  let [outputTokens, durationMs] = [0, 0];
  for (const event of requests) {
    const [output, own] = [event.payload.usage?.outputTokens, event.payload.durationMs];
    if (isWholeRequest(event) && usableOutputTokens(output) && usableDurationMs(own)) {
      outputTokens += output;
      durationMs += own;
    }
  }
  return tokensPerSecond(outputTokens, durationMs);
}
