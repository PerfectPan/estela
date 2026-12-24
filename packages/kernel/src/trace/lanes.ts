import type { EventOf, Trace, TraceEvent, TraceEventPayloads, TracePromptSnapshotPayload } from "../schema/index.ts";
import { compact } from "../utils.ts";

export const mainAgentId = (trace: Trace): string => trace.agents.find((a) => a.parentId == null)?.id ?? "main";
export const laneOf = (event: TraceEvent, mainId: string): string => event.agentId ?? mainId;

export const isPrompt = (e: TraceEvent): boolean =>
  e.kind === "user" &&
  !(e.payload.meta || e.payload.compactSummary || e.payload.command || e.payload.injected || e.payload.continued);

const recordKey = (event: TraceEvent): string => `${event.source.file}\0${event.source.line}`;

export function recordUserStart(events: readonly TraceEvent[], at: number): number {
  let first = at;
  while (first > 0 && events[first - 1]!.kind === "user" && recordKey(events[first - 1]!) === recordKey(events[at]!)) {
    first -= 1;
  }
  return first;
}

export function promptStarts(trace: Trace, lane?: string): TraceEvent[] {
  const [mainId, seen] = [mainAgentId(trace), new Set<string>()];
  const out: TraceEvent[] = [];
  for (const e of trace.events) {
    if (!isPrompt(e) || (lane !== undefined && laneOf(e, mainId) !== lane)) {
      continue;
    }
    const key = `${laneOf(e, mainId)}\0${recordKey(e)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(e);
    }
  }
  return out;
}

export const requestUsage = (event: EventOf<"request">): { inputTokens?: number; outputTokens?: number } =>
  compact({ inputTokens: event.payload.usage?.inputTokens, outputTokens: event.payload.usage?.outputTokens });

export function shadowedIn(events: readonly TraceEvent[]): Set<string> {
  const compactions = new Set(events.filter((e) => e.kind === "compaction").map((e) => e.id));
  return new Set(events.filter((e) => e.shadowedBy != null && compactions.has(e.shadowedBy)).map((e) => e.id));
}

export function laneIds(trace: Trace): string[] {
  const mainId = mainAgentId(trace);
  return [...new Set([mainId, ...trace.agents.map((l) => l.id), ...trace.events.map((e) => laneOf(e, mainId))])];
}

// Known-field narrowing: a system payload is not a union, so TypeScript needs a guard for `type === 'prompt_snapshot'`.
const isPromptSnapshot = (p: TraceEventPayloads["system"]): p is TracePromptSnapshotPayload =>
  p.type === "prompt_snapshot";

export const promptSnapshot = (event: TraceEvent): TracePromptSnapshotPayload | undefined =>
  event.kind === "system" && isPromptSnapshot(event.payload) ? event.payload : undefined;

export const snapshotHasSystemPrompt = (s: TracePromptSnapshotPayload | undefined): boolean =>
  Boolean(s?.systemPrompt?.length) || s?.systemPromptSameAs !== undefined;

export const snapshotHasTools = (s: TracePromptSnapshotPayload | undefined): boolean =>
  s?.tools !== undefined || s?.toolsSameAs !== undefined;

export const snapshotToolsEmpty = (s: TracePromptSnapshotPayload | undefined): boolean =>
  s?.tools !== undefined && s.tools.length === 0 && s.toolsSameAs === undefined;

export const latestSnapshot = (
  events: readonly TraceEvent[],
  test: (snapshot: TracePromptSnapshotPayload | undefined) => boolean
): TraceEvent | undefined => events.findLast((e) => test(promptSnapshot(e)));
