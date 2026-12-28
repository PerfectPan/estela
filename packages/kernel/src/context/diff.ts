import type {
  ContextSlot,
  ContextSlotName,
  PromptSlot,
  ReconstructResult,
  Trace,
  TracePromptSnapshotPayload
} from "../schema/index.ts";
import { z } from "zod/mini";
import { laneOf, mainAgentId, promptSnapshot } from "../trace/lanes.ts";
import { slotEventIds } from "../utils.ts";
import { reconstruct } from "./reconstruct.ts";

type SlotStatus = ContextSlot["status"];
export type SlotDiff =
  | { name: ContextSlotName; change: "unavailable"; before: SlotStatus; after: SlotStatus }
  | {
      name: ContextSlotName;
      change: "compared";
      before: SlotStatus;
      after: SlotStatus;
      added: string[];
      removed: string[];
      unchanged: string[];
    };
export type SystemDiff = { change: "unavailable" } | { change: "same" | "changed" };
export type ToolsDiff =
  | { change: "unavailable" }
  | { change: "same" }
  | { change: "changed"; names?: { added: string[]; removed: string[] } };
export type TokenDiff =
  | { status: "both"; before: number; after: number; delta: number }
  | { status: "incomplete"; before?: number; after?: number };
export type ContextDiffResult = {
  status: "compared";
  lane: string;
  beforeId: string;
  afterId: string;
  compactionIds: string[];
  entered: string[];
  left: string[];
  compacted: string[];
  slots: SlotDiff[];
  system: SystemDiff;
  tools: ToolsDiff;
  inputTokens: TokenDiff;
};
export type ContextDiffRejection =
  | { status: "rejected"; reason: "event-not-found"; missing: string[] }
  | { status: "rejected"; reason: "different-lanes"; lanes: [string, string] };
export type ContextDiff = ContextDiffResult | ContextDiffRejection;

const toolNameSchema = z.union([
  z.object({ name: z.string() }),
  z.object({ function: z.object({ name: z.string() }) })
]);

function toolNames(tools: readonly unknown[] | undefined): string[] | undefined {
  if (!tools) {
    return undefined;
  }
  const names: string[] = [];
  for (const tool of tools) {
    const parsed = toolNameSchema.safeParse(tool);
    if (!parsed.success) {
      return undefined;
    }
    names.push("name" in parsed.data ? parsed.data.name : parsed.data.function.name);
  }
  return names;
}

type Avail = Extract<ReconstructResult, { completeness: "full" | "partial" }>;
type Snap = TracePromptSnapshotPayload;
type Held = { id: string; snapshot?: Snap };
const slotOf = (r: Avail, n: ContextSlotName): ContextSlot => {
  const slot = r.slots.find((i) => i.name === n);
  if (!slot) {
    throw new Error(`missing context slot: ${n}`);
  }
  return slot;
};
const promptSlotOf = (r: Avail, n: "system" | "tools"): PromptSlot => {
  const slot = slotOf(r, n);
  if (slot.name !== "system" && slot.name !== "tools") {
    throw new Error(`expected prompt slot: ${n}`);
  }
  return slot;
};

function compareSlot(before: ContextSlot, after: ContextSlot): SlotDiff {
  if (before.status === "unavailable" || after.status === "unavailable") {
    return { name: before.name, change: "unavailable", before: before.status, after: after.status };
  }
  const [bIds, aIds] = [slotEventIds(before), slotEventIds(after)];
  const [was, now] = [new Set(bIds), new Set(aIds)];
  const [added, removed, unchanged] = [
    aIds.filter((i) => !was.has(i)),
    bIds.filter((i) => !now.has(i)),
    aIds.filter((i) => was.has(i))
  ];
  return {
    name: before.name,
    change: "compared",
    before: before.status,
    after: after.status,
    added,
    removed,
    unchanged
  };
}

const isTrunc = (s: Snap | undefined, f: string) => s?.$truncated?.some((p) => p[0] === f) ?? false;

export function diffContext(trace: Trace, firstId: string, secondId: string): ContextDiff {
  const pos = new Map(trace.events.map((e, i) => [e.id, i]));
  const missing = [firstId, secondId].filter((id) => !pos.has(id));
  if (missing.length) {
    return { status: "rejected", reason: "event-not-found", missing: [...new Set(missing)] };
  }
  const [beforeId, afterId] = pos.get(firstId)! <= pos.get(secondId)! ? [firstId, secondId] : [secondId, firstId];
  const mainId = mainAgentId(trace);
  const [lane, afterLane] = [
    laneOf(trace.events[pos.get(beforeId)!]!, mainId),
    laneOf(trace.events[pos.get(afterId)!]!, mainId)
  ];
  if (lane !== afterLane) {
    return { status: "rejected", reason: "different-lanes", lanes: [lane, afterLane] };
  }
  const [before, after] = [reconstruct(trace, beforeId), reconstruct(trace, afterId)];
  if (before.completeness === "unavailable" || after.completeness === "unavailable") {
    return { status: "rejected", reason: "event-not-found", missing: [beforeId, afterId] };
  }
  const byId = new Map(trace.events.map((e) => [e.id, e]));
  const snapOf = (id: string) => {
    const e = byId.get(id);
    return e ? promptSnapshot(e) : undefined;
  };
  const hold = (id: string, sameAs: (s: Snap) => string | undefined): Held => {
    const own = snapOf(id);
    const ref = own ? sameAs(own) : undefined;
    return ref === undefined ? { id, snapshot: own } : { id: ref, snapshot: snapOf(ref) };
  };
  const cmpPrompt = (
    b: PromptSlot,
    a: PromptSlot,
    field: "systemPrompt" | "tools",
    sameAs: (s: Snap) => string | undefined,
    key: (s: Snap) => unknown
  ): { change: "unavailable" | "same" } | { change: "changed"; was?: Held; now?: Held } => {
    if (b.status === "unavailable" || a.status === "unavailable") {
      return { change: "unavailable" };
    }
    if (b.recordedBy === undefined || a.recordedBy === undefined) {
      return { change: b.recordedBy === a.recordedBy ? "same" : "changed" };
    }
    const [was, now] = [hold(b.recordedBy, sameAs), hold(a.recordedBy, sameAs)];
    const eq =
      was.id === now.id ||
      (Boolean(was.snapshot && now.snapshot) &&
        !isTrunc(was.snapshot, field) &&
        !isTrunc(now.snapshot, field) &&
        key(was.snapshot!) === key(now.snapshot!));
    return eq ? { change: "same" } : { change: "changed", was, now };
  };

  const [wasIn, nowIn, remBefore] = [
    new Set(before.slots.flatMap(slotEventIds)),
    new Set(after.slots.flatMap(slotEventIds)),
    new Set(before.removedIds)
  ];
  const tok = (r: Avail) => r.tokens.find((g) => g.from === "request.inputTokens")?.tokens;
  const [bTok, aTok] = [tok(before), tok(after)];
  const sys = cmpPrompt(
    promptSlotOf(before, "system"),
    promptSlotOf(after, "system"),
    "systemPrompt",
    (s) => s.systemPromptSameAs,
    (s) => s.systemPrompt
  );
  const td = cmpPrompt(
    promptSlotOf(before, "tools"),
    promptSlotOf(after, "tools"),
    "tools",
    (s) => s.toolsSameAs,
    (s) => JSON.stringify(s.tools)
  );
  let tools: ToolsDiff = { change: td.change };
  if (td.change === "changed") {
    const [wn, nn] = [toolNames(td.was?.snapshot?.tools), toolNames(td.now?.snapshot?.tools)];
    if (wn && nn) {
      tools = {
        change: "changed",
        names: { added: nn.filter((n) => !wn.includes(n)), removed: wn.filter((n) => !nn.includes(n)) }
      };
    }
  }
  const compactionIds = trace.events
    .slice(pos.get(beforeId)! + 1, pos.get(afterId)! + 1)
    .filter((e) => e.kind === "compaction" && laneOf(e, mainId) === lane)
    .map((e) => e.id);
  return {
    status: "compared",
    lane,
    beforeId,
    afterId,
    compactionIds,
    entered: [...nowIn].filter((id) => !wasIn.has(id)),
    left: [...wasIn].filter((id) => !nowIn.has(id)),
    compacted: after.removedIds.filter((id) => !remBefore.has(id)),
    slots: after.slots.map((s) => compareSlot(slotOf(before, s.name), s)),
    system: { change: sys.change },
    tools,
    inputTokens:
      bTok !== undefined && aTok !== undefined
        ? { status: "both", before: bTok, after: aTok, delta: aTok - bTok }
        : { status: "incomplete", before: bTok, after: aTok }
  };
}
