import type {
  ContextSlot,
  ContextSlotName,
  ContextTokens,
  EventOf,
  EventSlot,
  PromptSlot,
  ReconstructResult,
  Trace,
  TraceEvent
} from "../schema/index.ts";
import {
  isPrompt,
  laneOf,
  latestSnapshot,
  mainAgentId,
  promptSnapshot,
  recordUserStart,
  requestUsage,
  shadowedIn,
  snapshotHasSystemPrompt,
  snapshotHasTools,
  snapshotToolsEmpty
} from "../trace/lanes.ts";

const MESSAGE_KINDS = new Set<TraceEvent["kind"]>(["user", "assistant", "reasoning", "tool_call", "tool_result"]);
const ALL_SLOTS: ContextSlotName[] = ["system", "tools", "summary", "messages", "currentTurn"];

const eventSlot = (name: EventSlot["name"], recorded: boolean, eventIds: string[]): EventSlot =>
  !recorded
    ? { name, status: "unavailable" }
    : eventIds.length > 0
      ? { name, status: "present", eventIds }
      : { name, status: "empty" };

const promptSlot = (name: PromptSlot["name"], recorded: boolean, snap?: TraceEvent, empty = false): PromptSlot =>
  !recorded
    ? { name, status: "unavailable" }
    : snap
      ? { name, status: empty ? "empty" : "present", recordedBy: snap.id }
      : { name, status: empty ? "empty" : "present" };

function partitionMessages(
  lastCompaction: EventOf<"compaction"> | undefined,
  visible: readonly TraceEvent[],
  isMain: boolean
): { summary: string[]; messages: string[]; current: string[] } {
  const summaries = new Set<string>();
  if (lastCompaction) {
    summaries.add(lastCompaction.id);
    if (lastCompaction.payload.summaryEventId) {
      summaries.add(lastCompaction.payload.summaryEventId);
    }
  }
  for (const e of visible) {
    if (e.kind === "user" && e.payload.compactSummary === true) {
      summaries.add(e.id);
    }
  }
  let start = isMain ? -1 : 0;
  for (let i = visible.length - 1; i >= 0; i--) {
    if (isPrompt(visible[i]!)) {
      start = recordUserStart(visible, i);
      break;
    }
  }
  const [summary, messages, current]: [string[], string[], string[]] = [[], [], []];
  visible.forEach((e, pos) => {
    if (summaries.has(e.id)) {
      summary.push(e.id);
    } else if (MESSAGE_KINDS.has(e.kind)) {
      (start >= 0 && pos >= start ? current : messages).push(e.id);
    }
  });
  return { summary, messages, current };
}

function buildSlots(
  trace: Trace,
  mainId: string,
  lane: string,
  prefix: readonly TraceEvent[],
  visible: readonly TraceEvent[],
  lastCompaction: EventOf<"compaction"> | undefined
): ContextSlot[] {
  const snaps = trace.events.map(promptSnapshot).filter((s) => s !== undefined);
  const sysSnap = snaps.some(snapshotHasSystemPrompt) ? latestSnapshot(prefix, snapshotHasSystemPrompt) : null;
  const toolsSnap = snaps.some(snapshotHasTools) ? latestSnapshot(prefix, snapshotHasTools) : null;
  const tools = trace.session.tools;
  const sysRec =
    trace.capabilities.includes("systemPrompt") &&
    Boolean(lane === mainId ? trace.session.systemPrompt : trace.agents.find((a) => a.id === lane)?.systemPrompt);
  const { summary, messages, current } = partitionMessages(lastCompaction, visible, lane === mainId);

  return [
    sysSnap === null ? promptSlot("system", sysRec) : promptSlot("system", sysSnap !== undefined, sysSnap),
    toolsSnap === null
      ? promptSlot("tools", tools != null, undefined, Array.isArray(tools) && tools.length === 0)
      : promptSlot(
          "tools",
          toolsSnap !== undefined,
          toolsSnap,
          toolsSnap !== undefined && snapshotToolsEmpty(promptSnapshot(toolsSnap))
        ),
    eventSlot(
      "summary",
      trace.capabilities.includes("compaction") || prefix.some((e) => e.kind === "compaction"),
      summary
    ),
    eventSlot("messages", true, messages),
    eventSlot("currentTurn", true, current)
  ];
}

function collectTokens(trace: Trace, index: number, mainId: string, lane: string, target: TraceEvent): ContextTokens[] {
  if (target.kind !== "request") {
    return [];
  }
  let comp: EventOf<"compaction"> | undefined;
  for (let i = index - 1; i >= 0; i--) {
    const e = trace.events[i]!;
    if (laneOf(e, mainId) === lane && (e.kind === "request" || e.kind === "compaction")) {
      comp = e.kind === "compaction" ? e : undefined;
      break;
    }
  }
  const tokens: ContextTokens[] = [];
  const { inputTokens } = requestUsage(target);
  if (inputTokens !== undefined) {
    tokens.push({ slots: [...ALL_SLOTS], tokens: inputTokens, from: "request.inputTokens" });
  }
  if (comp?.payload.postTokens !== undefined) {
    tokens.push({
      slots: ["system", "tools", "summary", "messages"],
      tokens: comp.payload.postTokens,
      from: "compaction.postTokens"
    });
  }
  return tokens;
}

export function reconstruct(trace: Trace, eventId: string): ReconstructResult {
  const index = trace.events.findLastIndex((e) => e.id === eventId);
  if (index < 0) {
    return { eventId, completeness: "unavailable", unavailable: ["event"] };
  }
  const [mainId, target] = [mainAgentId(trace), trace.events[index]!];
  const lane = laneOf(target, mainId);
  const prefix = trace.events.slice(0, index + 1).filter((e) => laneOf(e, mainId) === lane);
  const lastCompaction = prefix.findLast((e): e is EventOf<"compaction"> => e.kind === "compaction");
  const hidden = shadowedIn(prefix);
  const isRemoved = (e: TraceEvent) => hidden.has(e.id) || (e.kind === "compaction" && e !== lastCompaction);
  const visible = prefix.filter((e) => !isRemoved(e));
  const slots = buildSlots(trace, mainId, lane, prefix, visible, lastCompaction);
  const tokens = collectTokens(trace, index, mainId, lane, target);
  const unavailable = slots.filter((s) => s.status === "unavailable").map((s) => s.name);
  return {
    eventId,
    completeness: unavailable.length === 0 ? "full" : "partial",
    visibleIds: visible.map((e) => e.id),
    unavailable,
    slots,
    tokens,
    removedIds: prefix.filter(isRemoved).map((e) => e.id)
  };
}
