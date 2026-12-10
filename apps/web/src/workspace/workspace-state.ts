import type { LedgerFilter, LedgerLayout, LedgerModel } from '@/lib/ledger-model.ts'
import type { TimeRange } from '@/lib/timeline-scale.ts'
import type { InspectorTab } from './inspector/inspector-tab.ts'
import type { LoadedSession } from './load-session.ts'
import { batch, createComputed, createMemo, createSignal, on, untrack } from 'solid-js'
import { flattenLanes } from '@/lib/ledger-lanes.ts'
import {
  buildLedgerModel,
  countEvents,
  entryEventIds,
  entryMatches,
  flattenLedger,
  isFailedResult,
} from '@/lib/ledger-model.ts'
import { costOfEvents, mainAgentId, priceTrace, snapshotPricing } from '@rivus/estela-kernel'
import { timelineData } from './timeline/timeline-data.ts'

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
  }
  return next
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

  // Clear selection synchronously only if a live reset or rewrite removes the previously selected key completely.
  createComputed(
    on(
      model,
      current => {
        const key = untrack(selectedKey)
        if (key !== undefined && !keyExistsInModel(current, key)) {
          setSelectedKey(undefined)
        }
      },
      { defer: true },
    ),
  )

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
    const laneId = current.byId.get(eventId)?.agentId ?? mainAgentId(current.trace)
    const closed = new Set(collapsed())
    closed.delete(place.turnId)
    closed.delete(`l:${laneId}`)
    setCollapsed(closed)
    const open = new Set(expanded())
    for (const parent of place.parents) {
      if (parent !== key) {
        open.add(parent)
      }
    }
    setExpanded(open)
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

  /** Select an event from outside the ledger (a timeline bar): open what hides it, and drop filters that exclude it. */
  function reveal(eventId: string): void {
    const current = model()
    const place = current.locate.get(eventId)
    if (!place) {
      return
    }
    batch(() => {
      const key = selectionFor(eventId)
      openContainers(eventId, key)
      const entry = key ? current.entries.get(key) : undefined
      if (
        entry
        && !entryMatches(entry, current, {
          collapsed: collapsed(),
          expanded: expanded(),
          filter: filter(),
          range: range(),
        })
      ) {
        setFilter('all')
        setRange(undefined)
      }
      setSelectedKey(key)
      setRevealCount(count => count + 1)
    })
  }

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
    tab,
    setTab,
    comparePick,
    compareWith,
  }
}

export type WorkspaceState = ReturnType<typeof createWorkspaceState>
