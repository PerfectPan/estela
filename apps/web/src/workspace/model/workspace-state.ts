import type { RequestEntry, Trace, TraceEvent } from "@rivus/estela-kernel";
import { costOfEvents, eventMatcher, mainAgentId, priceTrace, snapshotPricing } from "@rivus/estela-kernel";
import { batch, createComputed, createMemo, createSignal, on, untrack } from "solid-js";
import * as lm from "./ledger-model.ts";
import * as lv from "./ledger-view.ts";
import type { LoadedSession } from "./load-session.ts";
import { inRange, timelineData, type TimeRange } from "./timeline-model.ts";

export const INSPECTOR_TABS = ["input", "output", "model", "compare", "raw"] as const;
export type InspectorTab = (typeof INSPECTOR_TABS)[number];
export type EventMatch = { event: TraceEvent; text: string; pattern: RegExp };
export type CompareChoices = { options: RequestEntry[]; previous?: string; beforeCompaction?: string };
const NO_COMPARE: CompareChoices = { options: [] };

export function compareChoices(model: lm.LedgerModel, eventId: string): CompareChoices {
  const found = model.requests.get(eventId);
  if (!found) {
    return NO_COMPARE;
  }
  const { lane, index } = found;
  const pos = new Map(model.trace.events.map((e, at) => [e.id, at]));
  const at = pos.get(eventId)!;
  const compaction = lane.markers
    .filter((m) => m.kind === "compaction")
    .map((m) => pos.get(m.eventId) ?? -1)
    .filter((p) => p >= 0 && p < at)
    .at(-1);
  return {
    options: lane.requests.filter((r) => r.id !== eventId),
    previous: index > 0 ? lane.requests[index - 1]!.id : undefined,
    beforeCompaction:
      compaction === undefined
        ? undefined
        : lane.requests.filter((r) => (pos.get(r.id) ?? Infinity) < compaction).at(-1)?.id
  };
}

export const compareTarget = (choices: CompareChoices, picked: string | undefined): string | undefined =>
  picked !== undefined && choices.options.some((o) => o.id === picked)
    ? picked
    : (choices.previous ?? choices.options[0]?.id);

function createEventSearch(
  model: () => lm.LedgerModel,
  resetGen: () => number | undefined,
  reveal: (e: TraceEvent) => void
) {
  const [query, writeQuery] = createSignal("");
  const [cursor, setCursor] = createSignal<string>();
  const matcher = createMemo(() => eventMatcher(query()));
  const results = createMemo<
    | {
        matcher: NonNullable<ReturnType<typeof eventMatcher>>;
        resetGen?: number;
        scanned: number;
        matches: EventMatch[];
      }
    | undefined
  >((prev) => {
    const cur = matcher();
    if (!cur) {
      return undefined;
    }
    const ledger = model();
    const gen = resetGen();
    const base = gen !== undefined && prev?.matcher === cur && prev.resetGen === gen ? prev : undefined;
    const matches = base?.matches.filter((hit) => lm.hasLedgerRow(ledger, hit.event)) ?? [];
    for (let i = base?.scanned ?? 0; i < ledger.trace.events.length; i++) {
      const event = ledger.trace.events[i]!;
      const text = cur.find(event);
      if (text !== undefined && lm.hasLedgerRow(ledger, event)) {
        matches.push({ event, text, pattern: cur.pattern });
      }
    }
    return { matcher: cur, resetGen: gen, scanned: ledger.trace.events.length, matches };
  });
  const matches = () => results()?.matches ?? [];
  const positions = createMemo(() => new Map(matches().map((hit, i) => [hit.event.id, i])));
  const pos = (id?: string) => (id === undefined ? -1 : (positions().get(id) ?? -1));
  const index = () => pos(cursor());
  return {
    query,
    setQuery: (v: string) => batch(() => (writeQuery(v), setCursor(undefined))),
    pattern: () => matcher()?.pattern,
    matches,
    index,
    current: () => matches()[index()],
    jump(step: 1 | -1): void {
      const list = matches();
      if (!list.length) {
        return;
      }
      const from = index() < 0 && step < 0 ? 0 : index();
      const hit = list[(from + step + list.length) % list.length]!;
      batch(() => (setCursor(hit.event.id), reveal(hit.event)));
    },
    setCursor,
    matchFor: (id?: string) => matches()[pos(id)]
  };
}

const toggled = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  if (!next.delete(id)) {
    next.add(id);
  }
  return next;
};

const [EVENT_ALIAS, LANE_ALIAS] = [/^@e\d+$/, /^@l\d+$/];
const srcFile = (t: Trace, f: string) => t.sourceFiles?.[Number(f)] ?? f;
const sameRec = (aT: Trace, a: TraceEvent, bT: Trace, b: TraceEvent) =>
  a.kind === b.kind &&
  a.ts === b.ts &&
  a.source.length === b.source.length &&
  srcFile(aT, a.source.file) === srcFile(bT, b.source.file) &&
  JSON.stringify(a.payload) === JSON.stringify(b.payload);

function remapAlias(prev: lm.LedgerModel, next: lm.LedgerModel, aliasId: string): string | undefined {
  const prevE = prev.byId.get(aliasId);
  if (!prevE) {
    return undefined;
  }
  const slot = next.byId.get(aliasId);
  if (slot && sameRec(prev.trace, prevE, next.trace, slot)) {
    return aliasId;
  }
  let match: string | undefined;
  for (const c of next.trace.events) {
    if (sameRec(prev.trace, prevE, next.trace, c)) {
      if (match !== undefined) {
        return undefined;
      }
      match = c.id;
    }
  }
  return match;
}

function sameLaneAlias(prev: lm.LedgerModel, next: lm.LedgerModel, laneId: string): boolean {
  const [p, n] = [prev.lanes.find((l) => l.id === laneId), next.lanes.find((l) => l.id === laneId)];
  if (!p || !n || p.title !== n.title) {
    return false;
  }
  if (!p.spawnEventId) {
    return true;
  }
  const mapped = EVENT_ALIAS.test(p.spawnEventId) ? remapAlias(prev, next, p.spawnEventId) : p.spawnEventId;
  return Boolean(mapped && n.spawnEventId === mapped);
}

const selExists = (m: lm.LedgerModel, s: lm.Selection) =>
  s.kind === "turn"
    ? m.turns.some((g) => g.id === s.turnId)
    : s.kind === "lane"
      ? m.lanes.some((l) => l.id === s.laneId)
      : m.entries.has(lm.selectionKey(s));

function reconcileReset(prev: lm.LedgerModel, next: lm.LedgerModel, sel: lm.Selection): lm.Selection | undefined {
  if (sel.kind === "event" || sel.kind === "hooks") {
    const id = sel.kind === "event" ? sel.eventId : sel.firstEventId;
    if (!EVENT_ALIAS.test(id)) {
      return selExists(next, sel) ? sel : undefined;
    }
    const mapped = remapAlias(prev, next, id);
    const nextSel: lm.Selection | undefined = !mapped
      ? undefined
      : sel.kind === "event"
        ? { kind: "event", eventId: mapped }
        : { kind: "hooks", firstEventId: mapped };
    return nextSel && selExists(next, nextSel) ? nextSel : undefined;
  }
  if (
    (sel.kind === "lane" || sel.kind === "subagent") &&
    LANE_ALIAS.test(sel.laneId) &&
    !sameLaneAlias(prev, next, sel.laneId)
  ) {
    return undefined;
  }
  return selExists(next, sel) ? sel : undefined;
}

function deriveSession(cur: LoadedSession) {
  const model = lm.buildLedgerModel(cur.trace);
  const cost = priceTrace(cur.trace, snapshotPricing());
  return {
    model,
    timeline: timelineData(cur.trace, model.lanes, model.byId),
    cost,
    turnCosts: new Map(model.turns.map((g) => [g.id, costOfEvents(cost, g.turn.eventIds)]))
  };
}

export function createWorkspaceState(session: () => LoadedSession) {
  const initSess = untrack(session);
  const initDerived = deriveSession(initSess);
  let reused = false;
  const derived = createMemo(() => {
    const cur = session();
    return !reused && cur === initSess ? ((reused = true), initDerived) : deriveSession(cur);
  });
  const model = () => derived().model;
  const [filter, setFilter] = createSignal<lm.LedgerFilter>("all");
  const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set());
  const [range, setRange] = createSignal<TimeRange>();
  const [dim, setDim] = createSignal(false);
  const [layout, writeLayout] = createSignal<lm.LedgerLayout>("turns");
  const [selection, setSelection] = createSignal<lm.Selection>();
  const [revealCount, setRevealCount] = createSignal(0);
  const [tab, setTab] = createSignal<InspectorTab>("input");
  const [comparePick, setComparePick] = createSignal<string>();

  const selectedKey = createMemo(() => (selection() ? lm.selectionKey(selection()!) : undefined));
  const rows = createMemo(() => {
    const v = { collapsed: collapsed(), expanded: expanded(), filter: filter(), range: range() };
    return layout() === "lanes" ? lv.flattenLanes(model(), v) : lv.flattenLedger(model(), v);
  });
  const eventCount = createMemo(() => lv.countEvents(session().trace, range()));
  const failures = createMemo(
    () => session().summary.failedTools ?? session().trace.events.filter(lm.isFailedResult).length
  );
  const selectedEntry = createMemo(() => (selectedKey() ? model().entries.get(selectedKey()!) : undefined));
  const selectedEventId = createMemo(() => (selectedEntry() ? lm.entryEventIds(selectedEntry()!)[0] : undefined));

  function selectionFor(eventId: string): lm.Selection | undefined {
    const m = model();
    const entry = m.entries.get(m.locate.get(eventId)?.entryId ?? "");
    return !entry
      ? undefined
      : layout() === "lanes" && entry.type === "subagent" && entry.eventId
        ? { kind: "event", eventId: entry.eventId }
        : lm.selectionOfEntry(entry);
  }

  function openContainers(eventId: string, key?: string): void {
    const m = model();
    const place = m.locate.get(eventId);
    if (!place) {
      return;
    }
    const entry = key ? m.entries.get(key) : undefined;
    const primary = entry && "eventId" in entry ? entry.eventId : undefined;
    const laneKey = `l:${m.byId.get(primary ?? eventId)?.agentId ?? mainAgentId(m.trace)}`;
    if (collapsed().has(place.turnId) || collapsed().has(laneKey)) {
      const next = new Set(collapsed());
      next.delete(place.turnId);
      next.delete(laneKey);
      setCollapsed(next);
    }
    const parents = place.parents.filter((p) => p !== key && !expanded().has(p));
    if (parents.length) {
      setExpanded(new Set([...expanded(), ...parents]));
    }
  }

  function setLayout(next: lm.LedgerLayout): void {
    if (next === layout()) {
      return;
    }
    const [m, entry, sel] = [model(), selectedEntry(), selection()];
    const eventId =
      selectedEventId() ?? (sel?.kind === "lane" ? m.lanes.find((l) => l.id === sel.laneId)?.spawnEventId : undefined);
    batch(() => {
      writeLayout(next);
      let nextSel: lm.Selection | undefined =
        entry?.type === "hooks" ? lm.selectionOfEntry(entry) : eventId ? selectionFor(eventId) : undefined;
      if (eventId) {
        openContainers(eventId, nextSel ? lm.selectionKey(nextSel) : undefined);
      }
      if (
        next === "lanes" &&
        entry?.type === "subagent" &&
        !rows().some((r) => r.key === (nextSel ? lm.selectionKey(nextSel) : undefined))
      ) {
        const laneSel: lm.Selection = { kind: "lane", laneId: entry.laneId };
        if (rows().some((r) => r.key === lm.selectionKey(laneSel))) {
          nextSel = laneSel;
        }
      }
      setSelection(nextSel);
    });
  }

  function reveal(eventId: string): void {
    const m = model();
    if (!m.locate.has(eventId)) {
      return;
    }
    batch(() => {
      const nextSel = selectionFor(eventId);
      const key = nextSel ? lm.selectionKey(nextSel) : undefined;
      openContainers(eventId, key);
      const row = key ? m.entries.get(key) : undefined;
      const entry = row?.type === "subagent" && row.eventId ? m.entries.get(`e:${row.eventId}`) : row;
      const view = { collapsed: collapsed(), expanded: expanded(), filter: filter(), range: range() };
      if (!inRange(m.byId.get(eventId)!.ts, range()) || (entry && !lv.entryMatches(entry, m, view))) {
        setFilter("all");
        setRange(undefined);
      }
      setSelection(nextSel);
      setRevealCount((c) => c + 1);
    });
  }

  const revealEvent = (e: TraceEvent) =>
    batch(() => (reveal(e.id), setTab(e.kind === "tool_result" ? "output" : "input")));
  const search = createEventSearch(model, () => session().resetGen, revealEvent);

  let prevSnap = { model: initDerived.model, resetGen: initSess.resetGen };
  createComputed(
    on(
      derived,
      (next) => {
        const [cur, curGen, prev] = [next.model, untrack(session).resetGen, prevSnap];
        prevSnap = { model: cur, resetGen: curGen };
        const isAppend = curGen !== undefined && curGen === prev.resetGen;
        if (!isAppend) {
          search.setCursor(
            (id) => search.matchFor(id && EVENT_ALIAS.test(id) ? remapAlias(prev.model, cur, id) : id)?.event.id
          );
        }
        const sel = untrack(selection);
        if (sel !== undefined) {
          const resolved = isAppend ? (selExists(cur, sel) ? sel : undefined) : reconcileReset(prev.model, cur, sel);
          if (resolved === undefined || lm.selectionKey(resolved) !== lm.selectionKey(sel)) {
            setSelection(resolved);
          }
        }
        const pick = untrack(comparePick);
        if (pick !== undefined && !isAppend && EVENT_ALIAS.test(pick)) {
          const mapped = remapAlias(prev.model, cur, pick);
          if (mapped !== pick) {
            setComparePick(mapped);
          }
        }
      },
      { defer: true }
    )
  );

  return {
    session,
    model,
    rows,
    eventCount,
    failures,
    filter,
    setFilter,
    range,
    setRange,
    dim,
    setDim,
    layout,
    setLayout,
    collapsed,
    expanded,
    selection,
    select: setSelection,
    selectedKey,
    revealCount,
    selectedEntry,
    selectedEventId,
    reveal,
    revealEvent,
    search,
    tab,
    setTab,
    comparePick,
    timeline: () => derived().timeline,
    cost: () => derived().cost,
    turnCosts: () => derived().turnCosts,
    toggleTurn: (id: string) => setCollapsed(toggled(collapsed(), id)),
    toggleLane: (id: string) => setCollapsed(toggled(collapsed(), `l:${id}`)),
    toggleEntry: (id: string) => setExpanded(toggled(expanded(), id)),
    compareWith: (id: string | undefined) => batch(() => (setComparePick(id), setTab("compare")))
  };
}

export type WorkspaceState = ReturnType<typeof createWorkspaceState>;
