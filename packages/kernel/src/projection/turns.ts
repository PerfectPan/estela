import type { Trace, TraceEvent } from "../schema/index.ts";
import { mainAgentId, promptStarts, recordUserStart, requestUsage, shadowedIn } from "../trace/lanes.ts";
import { compact, durationSum, recordedTsBounds, sumDefined } from "../utils.ts";
import { pairedTokensPerSecond } from "./tokens-per-second.ts";

export type TurnRow = { type: "event"; eventId: string } | { type: "hooks"; eventIds: string[]; count: number };
export type TurnTotals = {
  events: number;
  requests: number;
  inputTokens?: number;
  outputTokens?: number;
  failedTools: number;
  durationMs?: number;
  tokensPerSecond?: number;
};
export type Turn = {
  index: number;
  promptEventId?: string;
  startTs: number;
  endTs: number;
  eventIds: string[];
  rows: TurnRow[];
  totals: TurnTotals;
};

export function foldHookRuns(events: readonly TraceEvent[]): TurnRow[] {
  const rows: TurnRow[] = [];
  for (const e of events) {
    const last = rows.at(-1);
    if (e.kind !== "hook") {
      rows.push({ type: "event", eventId: e.id });
    } else if (last?.type === "hooks") {
      last.eventIds.push(e.id);
      last.count += 1;
    } else {
      rows.push({ type: "hooks", eventIds: [e.id], count: 1 });
    }
  }
  return rows;
}

function turnOf(index: number, events: TraceEvent[], prompt?: TraceEvent): Turn {
  const reqs = events.filter((e) => e.kind === "request");
  const { start: startTs, end: endTs } = recordedTsBounds(events);
  return compact({
    index,
    promptEventId: prompt?.id,
    startTs,
    endTs,
    eventIds: events.map((e) => e.id),
    rows: foldHookRuns(events),
    totals: compact({
      events: events.length,
      requests: reqs.length,
      inputTokens: sumDefined(reqs.map((e) => requestUsage(e).inputTokens)),
      outputTokens: sumDefined(reqs.map((e) => requestUsage(e).outputTokens)),
      failedTools: events.filter((e) => e.kind === "tool_result" && e.payload.isError === true).length,
      durationMs: durationSum(events),
      tokensPerSecond: pairedTokensPerSecond(reqs)
    })
  });
}

export function projectTurns(trace: Trace): Turn[] {
  const [accepted, starts] = [promptStarts(trace, mainAgentId(trace)), new Map<string, TraceEvent>()];
  for (let at = 0, next = 0; at < trace.events.length; at++) {
    if (accepted[next]?.id === trace.events[at]!.id) {
      starts.set(trace.events[recordUserStart(trace.events, at)]!.id, trace.events[at]!);
      next += 1;
    }
  }
  const turns: Turn[] = [];
  let [current, prompt]: [TraceEvent[], TraceEvent | undefined] = [[], undefined];
  for (const e of trace.events) {
    const start = starts.get(e.id);
    if (start !== undefined) {
      if (current.length > 0) {
        turns.push(turnOf(turns.length, current, prompt));
        current = [];
      }
      prompt = start;
    }
    current.push(e);
  }
  if (current.length > 0) {
    turns.push(turnOf(turns.length, current, prompt));
  }
  return turns;
}

export function hiddenAfterCompaction(trace: Trace, atEventId?: string): Set<string> {
  if (atEventId === undefined) {
    return shadowedIn(trace.events);
  }
  const at = trace.events.findLastIndex((e) => e.id === atEventId);
  return at < 0 ? new Set() : shadowedIn(trace.events.slice(0, at + 1));
}
