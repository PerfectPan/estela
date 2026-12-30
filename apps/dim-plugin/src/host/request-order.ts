import type { TraceEvent } from "@rivus/estela-kernel";

const OUTPUT_KINDS = new Set<TraceEvent["kind"]>(["reasoning", "assistant", "tool_call"]);

/** Moves each `request` event immediately before its first output event so `reconstruct` excludes its own output. */
export function placeRequestsBeforeOutput(events: TraceEvent[]): void {
  const firstOutput = new Map<string, number>();
  const moves: { reqIdx: number; targetIdx: number }[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    if (e.requestId === undefined) {
      continue;
    }
    if (OUTPUT_KINDS.has(e.kind) && !firstOutput.has(e.requestId)) {
      firstOutput.set(e.requestId, i);
    } else if (e.kind === "request") {
      const target = firstOutput.get(e.requestId);
      if (target !== undefined && target < i) {
        moves.push({ reqIdx: i, targetIdx: target });
      }
    }
  }
  if (moves.length === 0) {
    return;
  }
  const moved = new Set(moves.map((m) => m.reqIdx));
  const before = new Map<number, TraceEvent[]>();
  for (const { reqIdx, targetIdx } of moves) {
    const list = before.get(targetIdx) ?? [];
    list.push(events[reqIdx]!);
    before.set(targetIdx, list);
  }
  const reordered: TraceEvent[] = [];
  for (let i = 0; i < events.length; i++) {
    const insert = before.get(i);
    if (insert) {
      reordered.push(...insert);
    }
    if (!moved.has(i)) {
      reordered.push(events[i]!);
    }
  }
  for (let i = 0; i < reordered.length; i++) {
    const ev = reordered[i]!;
    ev.seq = i + 1;
    events[i] = ev;
  }
}
