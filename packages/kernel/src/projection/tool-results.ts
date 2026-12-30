import type { EventOf, Trace, TraceEvent } from "../schema/index.ts";
import { laneOf, mainAgentId } from "../trace/lanes.ts";

type Call = EventOf<"tool_call">;
type Result = EventOf<"tool_result">;
type Pending = { kind: "single"; call: Call } | { kind: "ambiguous"; count: number };

export function pairToolResults(trace: Trace) {
  const [main, pending, byCall] = [
    mainAgentId(trace),
    new Map<string, Map<string, Pending>>(),
    new Map<Call, Result>()
  ];
  const unpaired: Result[] = [];
  for (const e of trace.events) {
    if (e.kind !== "tool_call" && e.kind !== "tool_result") {
      continue;
    }
    const { callId, $truncated } = e.payload;
    if (!callId.trim() || $truncated?.some((p) => p[0] === "callId")) {
      if (e.kind === "tool_result") {
        unpaired.push(e);
      }
      continue;
    }
    const lane = laneOf(e, main);
    const calls = pending.get(lane) ?? new Map<string, Pending>();
    const open = calls.get(callId);
    if (e.kind === "tool_call") {
      // Why: sequential reuse is safe; overlapping calls with one id stay unmatched until all pass.
      const next: Pending = open
        ? { kind: "ambiguous", count: open.kind === "single" ? 2 : open.count + 1 }
        : { kind: "single", call: e };
      calls.set(callId, next);
      pending.set(lane, calls);
    } else if (!open || e.payload.orphan) {
      unpaired.push(e);
    } else if (open.kind === "single") {
      byCall.set(open.call, e);
      calls.delete(callId);
    } else {
      unpaired.push(e);
      if (open.count <= 1) {
        calls.delete(callId);
      } else {
        open.count -= 1;
      }
    }
  }
  return { byCall, unpaired };
}

export function pairedToolNames(trace: Trace): Map<TraceEvent, string> {
  const names = new Map<TraceEvent, string>();
  for (const [call, res] of pairToolResults(trace).byCall) {
    if (call.payload.name) {
      names.set(res, call.payload.name);
    }
  }
  return names;
}
