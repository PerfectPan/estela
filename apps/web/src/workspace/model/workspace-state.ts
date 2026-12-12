import type { Trace, TraceEvent } from '@rivus/estela-schema'
import type { LedgerFilter, LedgerLayout, LedgerModel } from '@/workspace/model/ledger-model.ts'
import type { TimeRange } from '@/workspace/model/timeline-scale.ts'
import type { InspectorTab } from '../inspector/inspector-tab.ts'
import type { LoadedSession } from './load-session.ts'
import { batch, createComputed, createMemo, createSignal, on, untrack } from 'solid-js'
import { flattenLanes } from '@/workspace/ledger/flatten-lanes.ts'
import {
  buildLedgerModel,
  countEvents,
  entryEventIds,
  entryMatches,
  flattenLedger,
  isFailedResult,
} from '@/workspace/model/ledger-model.ts'
import { costOfEvents, mainAgentId, priceTrace, snapshotPricing } from '@rivus/estela-kernel'
import { timelineData } from '../timeline/timeline-data.ts'
import { createEventSearch } from './event-search.ts'
import { inRange } from './timeline-scale.ts'

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
  }
  return next
}

const EVENT_ALIAS_RE = /^@e\d+$/
const LANE_ALIAS_RE = /^@l\d+$/

function resolvedSourceFile(trace: Trace, file: string): string {
  return trace.sourceFiles?.[Number(file)] ?? file
}

function sameEventRecord(prevTrace: Trace, prev: TraceEvent, nextTrace: Trace, next: TraceEvent): boolean {
  return (
    prev.kind === next.kind
    && prev.ts === next.ts
    && prev.source.length === next.source.length
    && resolvedSourceFile(prevTrace, prev.source.file) === resolvedSourceFile(nextTrace, next.source.file)
    && JSON.stringify(prev.payload) === JSON.stringify(next.payload)
  )
}

/**
 * Resolves a positional event alias (`@e<n>`) across a full reset: keeps it when the same event still
 * sits at that alias (e.g. compaction only set `shadowedBy`), remaps when uniquely matched elsewhere,
 * and returns `undefined` when rewritten or ambiguous so selection never silently jumps to another record.
 */
function remapEventAlias(prevModel: LedgerModel, nextModel: LedgerModel, aliasId: string): string | undefined {
  const prevEvent = prevModel.byId.get(aliasId)
  if (!prevEvent) {
    return undefined
  }
  const sameSlot = nextModel.byId.get(aliasId)
  if (sameSlot && sameEventRecord(prevModel.trace, prevEvent, nextModel.trace, sameSlot)) {
    return aliasId
  }
  let match: string | undefined
  for (const candidate of nextModel.trace.events) {
    if (sameEventRecord(prevModel.trace, prevEvent, nextModel.trace, candidate)) {
      if (match !== undefined) {
        return undefined
      }
      match = candidate.id
    }
  }
  return match
}

function keyExistsInModel(model: LedgerModel, key: string): boolean {
  if (model.entries.has(key)) {
    return true
  }
  if (model.turns.some(group => group.id === key)) {
    return true
  }
  return model.lanes.some(lane => `l:${lane.id}` === key)
}

function reconcileKeyOnReset(prevModel: LedgerModel, nextModel: LedgerModel, key: string): string | undefined {
  if (key.startsWith('e:') || key.startsWith('c:') || key.startsWith('h:')) {
    const id = key.slice(2)
    if (EVENT_ALIAS_RE.test(id)) {
      const mapped = remapEventAlias(prevModel, nextModel, id)
      const nextKey = mapped ? `${key.slice(0, 2)}${mapped}` : undefined
      return nextKey && keyExistsInModel(nextModel, nextKey) ? nextKey : undefined
    }
  } else if (key.startsWith('l:') || key.startsWith('s:')) {
    const laneId = key.slice(2)
    if (LANE_ALIAS_RE.test(laneId)) {
      const prevLane = prevModel.lanes.find(lane => lane.id === laneId)
      const nextLane = nextModel.lanes.find(lane => lane.id === laneId)
      if (!prevLane || !nextLane || prevLane.title !== nextLane.title) {
        return undefined
      }
      if (prevLane.spawnEventId) {
        const mappedSpawn = EVENT_ALIAS_RE.test(prevLane.spawnEventId)
          ? remapEventAlias(prevModel, nextModel, prevLane.spawnEventId)
          : prevLane.spawnEventId
        if (!mappedSpawn || nextLane.spawnEventId !== mappedSpawn) {
          return undefined
        }
      }
      return keyExistsInModel(nextModel, key) ? key : undefined
    }
  }
  return keyExistsInModel(nextModel, key) ? key : undefined
}

function deriveSession(current: LoadedSession) {
  const model: LedgerModel = buildLedgerModel(current.trace)
  const timeline = timelineData(current.trace, model.lanes, model.byId)
  // List prices of the recorded usage, from the kit's LiteLLM snapshot bundled through the kernel: the same
  // numbers on the dev server and in a report, which has no server to ask.
  const cost = priceTrace(current.trace, snapshotPricing())
  const turnCosts = new Map(model.turns.map(group => [group.id, costOfEvents(cost, group.turn.eventIds)]))
  return { model, timeline, cost, turnCosts }
}

/** All workspace UI state over a reactive loaded session: filters, range, collapse, selection. */
export function createWorkspaceState(session: () => LoadedSession) {
  // Compute the first snapshot eagerly so a malformed initial trace throws directly into `<ErrorBoundary>`
  // before child components mount, then recompute reactively whenever `session()` updates.
  const initialSession = untrack(session)
  const initialDerived = deriveSession(initialSession)
  let reusedInitial = false
  const derived = createMemo(() => {
    const current = session()
    if (!reusedInitial && current === initialSession) {
      reusedInitial = true
      return initialDerived
    }
    return deriveSession(current)
  })
  const model = () => derived().model
  const timeline = () => derived().timeline
  const cost = () => derived().cost
  const turnCosts = () => derived().turnCosts

  const [filter, setFilter] = createSignal<LedgerFilter>('all')
  const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set())
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const [range, setRange] = createSignal<TimeRange>()
  const [dim, setDim] = createSignal(false)
  const [layout, writeLayout] = createSignal<LedgerLayout>('turns')
  /** Key of the selected ledger row (an entry id, a turn id, or a lane id). */
  const [selectedKey, setSelectedKey] = createSignal<string>()
  /** Incremented by `reveal` so clicking a timeline bar for the already-selected event still scrolls it into view. */
  const [revealCount, setRevealCount] = createSignal(0)
  const [tab, setTab] = createSignal<InspectorTab>('input')
  /** The request the user picked to compare the selected one with; used while it stays on the selected lane. */
  const [comparePick, setComparePick] = createSignal<string>()

  const rows = createMemo(() => {
    const current = model()
    const view = {
      collapsed: collapsed(),
      expanded: expanded(),
      filter: filter(),
      range: range(),
    }
    return layout() === 'lanes' ? flattenLanes(current, view) : flattenLedger(current, view)
  })
  const eventCount = createMemo(() => countEvents(session().trace, range()))
  // The header's number (fold) and the chip use one rule: every failed tool result.
  const failures = createMemo(() => {
    const current = session()
    return current.summary.failedTools ?? current.trace.events.filter(isFailedResult).length
  })
  const selectedEntry = createMemo(() => {
    const key = selectedKey()
    return key ? model().entries.get(key) : undefined
  })
  const selectedEventId = createMemo(() => {
    const entry = selectedEntry()
    return entry ? entryEventIds(entry)[0] : undefined
  })

  /** A spawn is a subagent header in Turns and an ordinary tool-call row in Agents. */
  function selectionFor(eventId: string): string | undefined {
    const current = model()
    const place = current.locate.get(eventId)
    const entry = place ? current.entries.get(place.entryId) : undefined
    return layout() === 'lanes' && entry?.type === 'subagent' && entry.eventId ? `e:${entry.eventId}` : place?.entryId
  }

  /** Open ancestors only: a selected hook group keeps its own folded state. */
  function openContainers(eventId: string, key: string | undefined): void {
    const current = model()
    const place = current.locate.get(eventId)
    if (!place) {
      return
    }
    const entry = key && current.entries.get(key)
    const primary = entry && 'eventId' in entry ? entry.eventId : undefined
    const laneId = current.byId.get(primary ?? eventId)?.agentId ?? mainAgentId(current.trace)
    const laneKey = `l:${laneId}`
    if (collapsed().has(place.turnId) || collapsed().has(laneKey)) {
      const closed = new Set(collapsed())
      closed.delete(place.turnId)
      closed.delete(laneKey)
      setCollapsed(closed)
    }
    const parents = place.parents.filter(parent => parent !== key && !expanded().has(parent))
    if (parents.length) {
      setExpanded(new Set([...expanded(), ...parents]))
    }
  }

  /** Preserve the selected event when its containing row changes between layouts. */
  function setLayout(next: LedgerLayout): void {
    if (next === layout()) {
      return
    }
    const current = model()
    const entry = selectedEntry()
    // A subagent lane's header stands for its spawn call, which Turns draws as the subagent row. A lane
    // that only its events name has no spawn call to stand for, so it keeps no selection, as do the main
    // lane's header and the turn headers, which have no row in the other layout.
    const eventId = selectedEventId() ?? current.lanes.find(lane => `l:${lane.id}` === selectedKey())?.spawnEventId
    batch(() => {
      writeLayout(next)
      let key = entry?.type === 'hooks' ? entry.id : eventId ? selectionFor(eventId) : undefined
      if (eventId) {
        openContainers(eventId, key)
      }
      // A Requests chip can keep the child lane while excluding its spawn tool call.
      if (next === 'lanes' && entry?.type === 'subagent' && !rows().some(row => row.key === key)) {
        const laneKey = `l:${entry.laneId}`
        if (rows().some(row => row.key === laneKey)) {
          key = laneKey
        }
      }
      setSelectedKey(key)
    })
  }

  /** Reveal the event itself, even when a paired result or a child keeps its row in the range. */
  function reveal(eventId: string): void {
    const current = model()
    const place = current.locate.get(eventId)
    if (!place) {
      return
    }
    batch(() => {
      const key = selectionFor(eventId)
      openContainers(eventId, key)
      const row = key ? current.entries.get(key) : undefined
      const entry = row?.type === 'subagent' && row.eventId ? current.entries.get(`e:${row.eventId}`) : row
      if (
        !inRange(current.byId.get(eventId)!.ts, range())
        || (entry
          && !entryMatches(entry, current, {
            collapsed: collapsed(),
            expanded: expanded(),
            filter: filter(),
            range: range(),
          }))
      ) {
        setFilter('all')
        setRange(undefined)
      }
      setSelectedKey(key)
      setRevealCount(count => count + 1)
    })
  }

  /** Calls and results share a ledger row, but a result (including an orphan) belongs on Output. */
  function revealMatch(event: TraceEvent): void {
    batch(() => {
      reveal(event.id)
      setTab(event.kind === 'tool_result' ? 'output' : 'input')
    })
  }

  const search = createEventSearch(model, () => session().resetGen, revealMatch)

  // Clear or remap selection synchronously when a live update removes a key or reassigns a positional alias on reset.
  let previousSnapshot: { model: LedgerModel; resetGen: number | undefined } = {
    model: initialDerived.model,
    resetGen: initialSession.resetGen,
  }
  createComputed(
    on(
      derived,
      next => {
        const current = next.model
        const currentResetGen = untrack(session).resetGen
        const prev = previousSnapshot
        previousSnapshot = { model: current, resetGen: currentResetGen }
        const isAppend = currentResetGen !== undefined && currentResetGen === prev.resetGen
        if (!isAppend) {
          search.setCursor(id => {
            const nextId = id && EVENT_ALIAS_RE.test(id) ? remapEventAlias(prev.model, current, id) : id
            return search.matchFor(nextId)?.event.id
          })
        }
        const key = untrack(selectedKey)
        if (key !== undefined) {
          const resolved = isAppend
            ? keyExistsInModel(current, key)
              ? key
              : undefined
            : reconcileKeyOnReset(prev.model, current, key)
          if (resolved !== key) {
            setSelectedKey(resolved)
          }
        }
        const pick = untrack(comparePick)
        if (pick !== undefined && !isAppend && EVENT_ALIAS_RE.test(pick)) {
          const resolvedPick = remapEventAlias(prev.model, current, pick)
          if (resolvedPick !== pick) {
            setComparePick(resolvedPick)
          }
        }
      },
      { defer: true },
    ),
  )

  /** Compare the selected request with `eventId` (a timeline Shift-click or a quick pick) and show the diff. */
  function compareWith(eventId: string | undefined): void {
    batch(() => {
      setComparePick(eventId)
      setTab('compare')
    })
  }

  return {
    session,
    model,
    timeline,
    cost,
    turnCosts,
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
    toggleTurn: (id: string) => setCollapsed(toggled(collapsed(), id)),
    toggleLane: (id: string) => setCollapsed(toggled(collapsed(), `l:${id}`)),
    expanded,
    toggleEntry: (id: string) => setExpanded(toggled(expanded(), id)),
    selectedKey,
    setSelectedKey,
    revealCount,
    selectedEntry,
    selectedEventId,
    reveal,
    revealMatch,
    search,
    tab,
    setTab,
    comparePick,
    compareWith,
  }
}

export type WorkspaceState = ReturnType<typeof createWorkspaceState>
