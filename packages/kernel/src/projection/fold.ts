import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type { Trace, TraceEvent } from "../schema/index.ts";
import { mainAgentId, promptStarts } from "../trace/lanes.ts";
import { compact, durationSum, sumDefined } from "../utils.ts";
import { pairedTokensPerSecond, usableTokensPerSecond } from "./tokens-per-second.ts";

export type TraceFold = SessionSummary & { hasTree: boolean; hasShadowing: boolean; roots: TraceEvent[] };

export const summaryOf = (s: SessionSummary): SessionSummary =>
  compact({
    turns: s.turns,
    requests: s.requests,
    inputTokens: s.inputTokens,
    outputTokens: s.outputTokens,
    durationMs: s.durationMs,
    tokensPerSecond: usableTokensPerSecond(s.tokensPerSecond) ? s.tokensPerSecond : undefined,
    compactions: s.compactions,
    subagents: s.subagents,
    failedTools: s.failedTools,
    contextShape: s.contextShape
  });

/** @internal */
export const downsample = (values: number[], max = 120): number[] =>
  values.length <= max
    ? values.slice()
    : Array.from({ length: max }, (_, i) => values[Math.round((i * (values.length - 1)) / (max - 1))]!);

export function fold(trace: Trace): TraceFold {
  const [caps, reqs] = [new Set(trace.capabilities), trace.events.filter((e) => e.kind === "request")];
  const inputPoints = reqs.flatMap((e) =>
    e.payload.usage?.inputTokens === undefined ? [] : [e.payload.usage.inputTokens]
  );
  const [usage, durations] = [caps.has("usage"), caps.has("durations")];
  return {
    hasTree: trace.events.some((e) => e.parentId != null),
    hasShadowing: trace.events.some((e) => e.shadowedBy != null),
    roots: trace.events.filter((e) => e.parentId == null),
    turns: promptStarts(trace, mainAgentId(trace)).length,
    requests: caps.has("requests") ? reqs.length : undefined,
    inputTokens: usage ? sumDefined(reqs.map((e) => e.payload.usage?.inputTokens)) : undefined,
    outputTokens: usage ? sumDefined(reqs.map((e) => e.payload.usage?.outputTokens)) : undefined,
    durationMs: durations ? durationSum(trace.events) : undefined,
    tokensPerSecond: usage && durations ? pairedTokensPerSecond(reqs) : undefined,
    compactions: caps.has("compaction") ? trace.events.filter((e) => e.kind === "compaction").length : undefined,
    subagents: caps.has("subagents") ? trace.agents.filter((a) => a.parentId != null).length : undefined,
    failedTools: trace.events.filter((e) => e.kind === "tool_result" && e.payload.isError === true).length,
    contextShape: usage && inputPoints.length > 0 ? downsample(inputPoints) : undefined
  };
}
