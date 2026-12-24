import type { ContextSlot, ReconstructResult, Trace, TraceEvent } from "@rivus/estela-kernel";
import { compact, mainAgentId } from "@rivus/estela-kernel";

const SAFE_ID = /^[\w.:-]{1,128}$/;
const opt = (v: string | undefined, fn: (s: string) => string): string | undefined =>
  v === undefined ? undefined : fn(v);

export class TraceIds {
  private readonly trace: Trace;
  private readonly safe: (id: string) => boolean;
  private readonly eventIndex = new Map<string, number>();
  private readonly laneIndex = new Map<string, number>();
  private readonly lanes: string[];
  constructor(trace: Trace, unchanged: (id: string) => boolean) {
    this.trace = trace;
    this.safe = (id) => SAFE_ID.test(id) && unchanged(id);
    trace.events.forEach((e, i) => this.eventIndex.set(e.id, i));
    const mainId = mainAgentId(trace);
    this.lanes = [
      ...new Set([mainId, ...trace.agents.map((a) => a.id), ...trace.events.map((e) => e.agentId ?? mainId)])
    ];
    this.lanes.forEach((id, i) => this.laneIndex.set(id, i));
  }
  private alias = (id: string, index: Map<string, number>, tag: "e" | "l"): string =>
    this.safe(id) ? id : index.has(id) ? `@${tag}${index.get(id)!}` : `@${tag}?`;
  private ref = (id: string, index: Map<string, number>, tag: "e" | "l", re: RegExp): string =>
    index.has(id) ? this.alias(id, index, tag) : re.test(id) ? `@${tag}?` : id;
  event = (id: string): string => this.alias(id, this.eventIndex, "e");
  events = (ids: readonly string[]): string[] => ids.map(this.event);
  reference = (id: string): string => this.ref(id, this.eventIndex, "e", /^@e\d+$/);
  laneReference = (id: string): string => this.ref(id, this.laneIndex, "l", /^@l\d+$/);
  lane = (id: string): string => this.alias(id, this.laneIndex, "l");
  isShown = (id: string): boolean => /^@[el](?:\d+|\?)$/.test(id);
  findEvent(shown: string): string | undefined {
    const alias = /^@e(\d+)$/.exec(shown);
    if (!alias) {
      return this.eventIndex.has(shown) && this.safe(shown) ? shown : undefined;
    }
    const id = this.trace.events[Number(alias[1])]?.id;
    return id !== undefined && this.eventIndex.get(id) === Number(alias[1]) ? id : undefined;
  }
  findLane(shown: string): string | undefined {
    const alias = /^@l(\d+)$/.exec(shown);
    return alias ? this.lanes[Number(alias[1])] : this.laneIndex.has(shown) && this.safe(shown) ? shown : undefined;
  }
  shown = (trace: Trace): Trace => ({
    ...trace,
    agents: trace.agents.map((l) => ({
      ...l,
      id: this.laneReference(l.id),
      ...compact({ parentId: opt(l.parentId, this.laneReference), spawnEventId: opt(l.spawnEventId, this.reference) })
    })),
    events: trace.events.map((e) => this.eventShown(e))
  });
  eventShown<E extends TraceEvent>(event: E): E {
    const shown = compact({
      id: this.event(event.id),
      agentId: opt(event.agentId, this.lane),
      parentId: opt(event.parentId, this.reference),
      shadowedBy: opt(event.shadowedBy, this.reference)
    });
    const payload: TraceEvent["payload"] =
      event.kind === "compaction" && event.payload.summaryEventId !== undefined
        ? { ...event.payload, summaryEventId: this.reference(event.payload.summaryEventId) }
        : event.kind === "system" &&
            (event.payload.systemPromptSameAs !== undefined || event.payload.toolsSameAs !== undefined)
          ? {
              ...event.payload,
              ...compact({
                systemPromptSameAs: opt(event.payload.systemPromptSameAs, this.reference),
                toolsSameAs: opt(event.payload.toolsSameAs, this.reference)
              })
            }
          : event.payload;
    // Known-union narrowing: preserves exact union member `E` and any caller-added fields (e.g. EventDetail).
    return { ...event, ...shown, payload } as E;
  }
  private slotShown = (slot: ContextSlot): ContextSlot =>
    "eventIds" in slot
      ? { ...slot, eventIds: this.events(slot.eventIds) }
      : "recordedBy" in slot && slot.recordedBy !== undefined
        ? { ...slot, recordedBy: this.reference(slot.recordedBy) }
        : slot;
  surface(result: ReconstructResult): ReconstructResult {
    const eventId = this.event(result.eventId);
    return result.completeness === "unavailable"
      ? { ...result, eventId }
      : {
          ...result,
          eventId,
          slots: result.slots.map(this.slotShown),
          visibleIds: this.events(result.visibleIds),
          removedIds: this.events(result.removedIds)
        };
  }
}
