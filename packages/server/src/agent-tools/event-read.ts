import type { EventDetail, TraceIds } from "@rivus/estela-core";
import type { ReconstructResult } from "@rivus/estela-kernel";
import { capStrings, compact, slotEventIds } from "@rivus/estela-kernel";
import * as b from "./bounds.ts";

export const DEFAULT_MAX_CHARS = 2000;

export function eventResult(
  traceId: string,
  d: EventDetail,
  mainLane: string,
  options: { maxChars: number; original: boolean },
  r: b.Redaction
) {
  const { $truncated: _view, ...payload }: Record<string, unknown> = d.payload;
  const orig = options.original && d.originalStatus === "available" ? d.original : undefined;
  const origReason = options.original && d.originalStatus === "unavailable" ? d.reason : undefined;
  const fields = { id: d.id, seq: d.seq, ts: b.iso(d.ts), kind: d.kind, lane: d.agentId ?? mainLane };
  const parts = r.value({ fields, payload, original: orig });
  const build = (max: number, omitted: ("original" | "payload")[]) => {
    const cut: b.CutPath[] = [];
    const capped = (part: "payload" | "original", value: unknown): unknown => {
      const out = capStrings(value, max);
      cut.push(...out.truncated.map((p) => [part, ...p]));
      return out.value;
    };
    const c = (v: string | undefined, bound: number, path: b.CutPath) => b.clip(v, bound, path, cut, r);
    const event = compact({
      ...parts.fields,
      payload: omitted.includes("payload") ? {} : capped("payload", parts.payload),
      original:
        parts.original !== undefined && !omitted.includes("original") ? capped("original", parts.original) : undefined,
      source: { file: c(d.source.file, Math.min(b.PATH_CHARS, max), ["source", "file"])!, line: d.source.line },
      parentId: c(d.parentId, max, ["parentId"]),
      shadowedBy: c(d.shadowedBy, max, ["shadowedBy"]),
      requestId: c(d.requestId, Math.min(b.FIELD_CHARS, max), ["requestId"]),
      originalUnavailable: c(origReason, Math.min(b.PROMPT_CHARS, max), ["originalUnavailable"]),
      truncated: cut.length > 0 ? cut : undefined,
      omitted: omitted.length > 0 ? omitted : undefined
    });
    return { traceId, maxChars: max, event };
  };
  let [max, result] = [options.maxChars, build(options.maxChars, [])];
  while (b.jsonChars(result) > b.RESULT_CHARS && max > 256) {
    result = build((max = Math.max(256, Math.floor(max * 0.75))), []);
  }
  const steps: ("original" | "payload")[][] =
    parts.original === undefined ? [["payload"]] : [["original"], ["original", "payload"]];
  for (const omitted of steps) {
    if (b.jsonChars(result) <= b.RESULT_CHARS) {
      break;
    }
    result = build(max, omitted);
  }
  return result;
}

export function surfaceResult(traceId: string, surface: ReconstructResult, ids: TraceIds, _redaction?: b.Redaction) {
  if (surface.completeness === "unavailable") {
    throw new TypeError(`no event ${surface.eventId} in ${traceId}`);
  }
  const { completeness, unavailable, tokens, visibleIds, removedIds } = surface;
  return b.shrinkToFit(b.SURFACE_IDS, 1, (keep) => {
    const cut: b.CutPath[] = [];
    const tail = (list: readonly string[], path: b.CutPath) => b.lastIds(list, keep, path, ids, cut);
    const slots = surface.slots.map((slot, i) => {
      const list = slotEventIds(slot);
      const recordedBy = "recordedBy" in slot && slot.recordedBy !== undefined ? ids.event(slot.recordedBy) : undefined;
      const eventIds = tail(list, ["slots", i, "eventIds"]);
      return compact({ name: slot.name, status: slot.status, eventIds, eventCount: list.length, recordedBy });
    });
    const head = { traceId, eventId: ids.event(surface.eventId), completeness, unavailable, slots, tokens };
    const lists = {
      visibleIds: tail(visibleIds, ["visibleIds"]),
      visibleCount: visibleIds.length,
      removedIds: tail(removedIds, ["removedIds"]),
      removedCount: removedIds.length
    };
    return b.withCut({ ...head, ...lists }, cut);
  });
}
