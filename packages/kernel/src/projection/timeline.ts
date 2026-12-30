import type { Lane } from "@rivus/agent-kit/transcript";
import type { EventOf, Trace, TraceEvent } from "../schema/index.ts";
import { laneOf, mainAgentId, promptStarts, requestUsage } from "../trace/lanes.ts";
import { compact } from "../utils.ts";
import { requestTokensPerSecond } from "./tokens-per-second.ts";
import { pairedToolNames } from "./tool-results.ts";

export type RequestEntry = {
  id: string;
  seq: number;
  ts: number;
  agentId: string;
  model?: string;
  granularity?: EventOf<"request">["payload"]["granularity"];
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  tokensPerSecond?: number;
  eventIds: string[];
};
export type LaneMarker =
  | { kind: "prompt"; eventId: string; ts: number }
  | { kind: "failed-tool"; eventId: string; ts: number; callId?: string; name?: string }
  | { kind: "compaction"; eventId: string; ts: number; trigger?: string; preTokens?: number; postTokens?: number };
type LaneBase = { id: string; parentId?: string; spawnEventId?: string; title?: string; depth: number };
export type TimelineLane =
  | (LaneBase & { status: "unavailable" })
  | (LaneBase & { status: "available"; requests: RequestEntry[]; markers: LaneMarker[] });

export function projectRequests(trace: Trace): RequestEntry[] {
  const [mainId, members] = [mainAgentId(trace), new Map<string, string[]>()];
  for (const e of trace.events) {
    if (e.requestId != null && e.kind !== "request") {
      const list = members.get(e.requestId) ?? [];
      list.push(e.id);
      members.set(e.requestId, list);
    }
  }
  return trace.events
    .filter((e) => e.kind === "request")
    .map((e) =>
      compact({
        id: e.id,
        seq: e.seq,
        ts: e.ts,
        agentId: laneOf(e, mainId),
        eventIds: e.requestId ? (members.get(e.requestId) ?? []) : [],
        model: e.payload.model,
        granularity: e.payload.granularity,
        ...requestUsage(e),
        durationMs: e.payload.durationMs,
        tokensPerSecond: requestTokensPerSecond(e)
      })
    );
}

export function toolCallNames(trace: Trace): Map<string, string> {
  const names = new Map<string, string>();
  for (const e of trace.events) {
    if (e.kind === "tool_call" && e.payload.callId && e.payload.name) {
      names.set(e.payload.callId, e.payload.name);
    }
  }
  return names;
}

function marker(e: TraceEvent, prompts: Set<string>, names: Map<TraceEvent, string>): LaneMarker | undefined {
  if (prompts.has(e.id)) {
    return { kind: "prompt", eventId: e.id, ts: e.ts };
  }
  if (e.kind === "tool_result" && e.payload.isError === true) {
    const callId = e.payload.callId || undefined;
    return compact({
      kind: "failed-tool" as const,
      eventId: e.id,
      ts: e.ts,
      callId,
      name: callId ? names.get(e) : undefined
    });
  }
  if (e.kind === "compaction") {
    const { trigger, preTokens, postTokens } = e.payload;
    return compact({ kind: "compaction" as const, eventId: e.id, ts: e.ts, trigger, preTokens, postTokens });
  }
  return undefined;
}

export function projectLanes(trace: Trace): TimelineLane[] {
  const [mainId, lanes, parents] = [
    mainAgentId(trace),
    new Map<string, TimelineLane>(),
    new Map<string, string | undefined>()
  ];
  const add = (id: string, info?: Lane) => {
    if (lanes.has(id)) {
      return;
    }
    const base: LaneBase = compact({
      id,
      depth: 0,
      parentId: info?.parentId || undefined,
      spawnEventId: info?.spawnEventId || undefined,
      title: info?.title || undefined
    });
    const lane: TimelineLane =
      info?.unavailable === true
        ? { ...base, status: "unavailable" }
        : { ...base, status: "available", requests: [], markers: [] };
    lanes.set(id, lane);
    parents.set(id, id === mainId ? undefined : (info?.parentId ?? mainId));
  };
  add(
    mainId,
    trace.agents.find((a) => a.id === mainId)
  );
  trace.agents.forEach((a) => add(a.id, a));
  trace.events.forEach((e) => add(laneOf(e, mainId)));
  for (const req of projectRequests(trace)) {
    const lane = lanes.get(req.agentId);
    if (lane?.status === "available") {
      lane.requests.push(req);
    }
  }
  const [prompts, names] = [new Set(promptStarts(trace).map((e) => e.id)), pairedToolNames(trace)];
  for (const e of trace.events) {
    const found = marker(e, prompts, names);
    const lane = found ? lanes.get(laneOf(e, mainId)) : undefined;
    if (found && lane?.status === "available") {
      lane.markers.push(found);
    }
  }
  for (const lane of lanes.values()) {
    const seen = new Set([lane.id]);
    for (let c = parents.get(lane.id); c !== undefined && !seen.has(c); c = parents.get(c)) {
      seen.add(c);
      lane.depth += 1;
    }
  }
  return [...lanes.values()];
}
