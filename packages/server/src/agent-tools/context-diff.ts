import type { TraceIds } from "@rivus/estela-core";
import type { ContextDiff } from "@rivus/estela-kernel";
import { compact } from "@rivus/estela-kernel";
import * as b from "./bounds.ts";

export function diffContextResult(
  traceId: string,
  diff: ContextDiff,
  ids: TraceIds,
  r: b.Redaction,
  asked: { before: string; after: string }
) {
  if (diff.status === "rejected") {
    throw new TypeError(
      diff.reason === "event-not-found"
        ? `no event ${diff.missing[0] ?? asked.before} in ${traceId}`
        : `events ${asked.before} and ${asked.after} are on different lanes (${ids.lane(diff.lanes[0])} and ${ids.lane(diff.lanes[1])}); estela_diff_context compares two events on one lane`
    );
  }
  const inputTokens =
    diff.inputTokens.status === "both"
      ? { before: diff.inputTokens.before, after: diff.inputTokens.after, delta: diff.inputTokens.delta }
      : compact({ before: diff.inputTokens.before, after: diff.inputTokens.after });
  return b.shrinkToFit(b.SURFACE_IDS, 0, (keep) => {
    const cut: b.CutPath[] = [];
    const tail = (list: readonly string[], path: b.CutPath) => b.lastIds(list, keep, path, ids, cut);
    const tn = diff.tools.change === "changed" ? diff.tools.names : undefined;
    const tools =
      diff.tools.change !== "changed"
        ? { change: diff.tools.change }
        : tn
          ? {
              change: "changed" as const,
              added: b.clipList(tn.added, keep, ["tools", "added"], cut, r, true),
              addedCount: tn.added.length,
              removed: b.clipList(tn.removed, keep, ["tools", "removed"], cut, r, true),
              removedCount: tn.removed.length
            }
          : { change: "changed" as const };
    const slots = diff.slots.map((s, i) => {
      const head = { name: s.name, change: s.change, before: s.before, after: s.after };
      return s.change === "unavailable"
        ? { ...head, change: "unavailable" as const }
        : {
            ...head,
            change: "compared" as const,
            added: tail(s.added, ["slots", i, "added"]),
            addedCount: s.added.length,
            removed: tail(s.removed, ["slots", i, "removed"]),
            removedCount: s.removed.length,
            unchangedCount: s.unchanged.length
          };
    });
    const head = {
      traceId,
      lane: ids.lane(diff.lane),
      beforeId: ids.event(diff.beforeId),
      afterId: ids.event(diff.afterId)
    };
    return b.withCut(
      {
        ...head,
        compactionIds: tail(diff.compactionIds, ["compactionIds"]),
        compactionCount: diff.compactionIds.length,
        entered: tail(diff.entered, ["entered"]),
        enteredCount: diff.entered.length,
        left: tail(diff.left, ["left"]),
        leftCount: diff.left.length,
        compacted: tail(diff.compacted, ["compacted"]),
        compactedCount: diff.compacted.length,
        slots,
        system: diff.system,
        tools,
        inputTokens
      },
      cut
    );
  });
}
