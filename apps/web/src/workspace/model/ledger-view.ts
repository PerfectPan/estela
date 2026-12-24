import type { Trace } from "@rivus/estela-kernel";
import * as kernel from "@rivus/estela-kernel";
import {
  entryEventIds,
  hookEntry,
  isFailedResult,
  selectionOfEntry,
  type Entry,
  type LedgerFilter,
  type LedgerModel,
  type Selection,
  type TurnGroup
} from "./ledger-model.ts";
import { inRange } from "./timeline-model.ts";

export interface LedgerView {
  collapsed: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
  filter: LedgerFilter;
  range?: { from: number; to: number };
}

type RowBase = { key: string; selection: Selection; size: number };
export type VirtualRow = RowBase &
  (
    | { type: "turn"; group: TurnGroup; collapsed: boolean }
    | { type: "entry"; entry: Entry; depth: 0 | 1; expanded: boolean; lane: boolean }
    | { type: "lane"; laneId: string; title?: string; unavailable?: true; collapsed: boolean; requests: number }
  );

const ROW_SIZE = { turn: 40, event: 36, hooks: 30, compaction: 44 } as const;
const rowSize = (e: Entry) =>
  e.type === "hooks" ? ROW_SIZE.hooks : e.type === "compaction" ? ROW_SIZE.compaction : ROW_SIZE.event;

export function entryMatches(entry: Entry, model: LedgerModel, view: LedgerView): boolean {
  if (entry.type === "subagent") {
    const spawn = entry.eventId ? model.entries.get(`e:${entry.eventId}`) : undefined;
    return (
      (spawn !== undefined && entryMatches(spawn, model, view)) ||
      entry.children.some((c) => entryMatches(c, model, view))
    );
  }
  if (!entryEventIds(entry).some((id) => inRange(model.byId.get(id)!.ts, view.range))) {
    return false;
  }
  if (view.filter === "all") {
    return true;
  }
  if (entry.type !== "event") {
    return false;
  }
  if (view.filter === "requests") {
    return entry.kind === "request";
  }
  if (view.filter === "tools") {
    return entry.kind === "tool";
  }
  return (
    entry.kind === "tool" &&
    (isFailedResult(entry.resultId ? model.byId.get(entry.resultId) : undefined) ||
      isFailedResult(model.byId.get(entry.eventId)))
  );
}

function pushEntry(
  out: VirtualRow[],
  entry: Entry,
  depth: 0 | 1,
  lane: boolean,
  model: LedgerModel,
  view: LedgerView
): void {
  if (!entryMatches(entry, model, view)) {
    return;
  }
  const expanded = view.expanded.has(entry.id) || (view.filter !== "all" && entry.type === "subagent");
  out.push({
    key: entry.id,
    selection: selectionOfEntry(entry),
    type: "entry",
    entry,
    depth,
    expanded,
    lane,
    size: rowSize(entry)
  });
  if (!expanded) {
    return;
  }
  if (entry.type === "subagent") {
    for (const child of entry.children) {
      pushEntry(out, child, 1, true, model, view);
    }
  } else if (entry.type === "hooks") {
    for (const eid of entry.eventIds) {
      const hook = hookEntry(eid);
      if (entryMatches(hook, model, view)) {
        out.push({
          key: hook.id,
          selection: selectionOfEntry(hook),
          type: "entry",
          entry: hook,
          depth: 1,
          expanded: false,
          lane,
          size: ROW_SIZE.event
        });
      }
    }
  }
}

function pushGroup(
  out: VirtualRow[],
  header: VirtualRow,
  entries: readonly Entry[],
  collapsed: boolean,
  model: LedgerModel,
  view: LedgerView
): void {
  const rows: VirtualRow[] = [];
  for (const entry of entries) {
    pushEntry(rows, entry, 0, false, model, view);
  }
  if ((view.filter !== "all" || view.range !== undefined) && !rows.length) {
    return;
  }
  out.push(header);
  if (!collapsed) {
    for (const row of rows) {
      out.push(row);
    }
  }
}

export function flattenLedger(model: LedgerModel, view: LedgerView): VirtualRow[] {
  const out: VirtualRow[] = [];
  for (const group of model.turns) {
    const collapsed = view.collapsed.has(group.id);
    pushGroup(
      out,
      {
        key: group.id,
        selection: { kind: "turn", turnId: group.id },
        type: "turn",
        group,
        collapsed,
        size: ROW_SIZE.turn
      },
      group.entries,
      collapsed,
      model,
      view
    );
  }
  return out;
}

export function flattenLanes(model: LedgerModel, view: LedgerView): VirtualRow[] {
  const out: VirtualRow[] = [];
  const byLane = new Map<string, Entry[]>();
  const mainId = kernel.mainAgentId(model.trace);
  const add = (entry: Entry): void => {
    if (entry.type === "subagent") {
      const spawn = entry.eventId ? model.entries.get(`e:${entry.eventId}`) : undefined;
      if (spawn) {
        add(spawn);
      }
      entry.children.forEach(add);
      return;
    }
    const laneId = model.byId.get(entryEventIds(entry)[0]!)?.agentId ?? mainId;
    const list = byLane.get(laneId) ?? [];
    list.push(entry);
    byLane.set(laneId, list);
  };
  model.turns.forEach((t) => t.entries.forEach(add));
  for (const lane of model.lanes) {
    const key = `l:${lane.id}`;
    const collapsed = view.collapsed.has(key);
    const header: VirtualRow = {
      key,
      selection: { kind: "lane", laneId: lane.id },
      type: "lane",
      laneId: lane.id,
      title: lane.title,
      ...(lane.status === "unavailable" ? { unavailable: true as const } : {}),
      collapsed,
      requests: lane.status === "available" ? lane.requests.length : 0,
      size: ROW_SIZE.turn
    };
    pushGroup(out, header, byLane.get(lane.id) ?? [], collapsed, model, view);
  }
  return out;
}

export const moveSelection = (count: number, current: number, delta: number): number =>
  count === 0 ? -1 : current < 0 ? (delta < 0 ? count - 1 : 0) : Math.min(count - 1, Math.max(0, current + delta));

export const countEvents = (trace: Trace, range?: { from: number; to: number }): number =>
  range ? trace.events.filter((e) => inRange(e.ts, range)).length : trace.events.length;

export function anchorIndex(rows: readonly VirtualRow[], model: LedgerModel, key: string | undefined): number {
  if (!key) {
    return -1;
  }
  const at = rows.findIndex((r) => r.key === key);
  if (at >= 0) {
    return at;
  }
  const entry = model.entries.get(key);
  const eventId = entry ? entryEventIds(entry)[0] : undefined;
  if (!eventId) {
    return -1;
  }
  const turnId = model.locate.get(eventId)?.turnId;
  const turnAt = turnId !== undefined ? rows.findIndex((r) => r.key === turnId) : -1;
  return turnAt >= 0
    ? turnAt
    : rows.findIndex((r) => r.key === `l:${model.byId.get(eventId)?.agentId ?? kernel.mainAgentId(model.trace)}`);
}
