import type { RequestEntry, TimelineLane, Trace, TraceEvent, Turn } from '@rivus/estela-kernel'
import * as kernel from '@rivus/estela-kernel'
import { inRange } from './timeline-model.ts'

export type AvailableTimelineLane = Extract<TimelineLane, { status: 'available' }>
export type RowKind =
  | 'user'
  | 'request'
  | 'tool'
  | 'reasoning'
  | 'reply'
  | 'subagent'
  | 'system'
  | 'hook'
  | 'compaction'
  | 'unknown'
export type LedgerFilter = 'all' | 'requests' | 'tools' | 'failures'
export type LedgerLayout = 'turns' | 'lanes'

export type Selection =
  | { readonly kind: 'turn'; readonly turnId: string }
  | { readonly kind: 'lane'; readonly laneId: string }
  | { readonly kind: 'event'; readonly eventId: string }
  | { readonly kind: 'hooks'; readonly firstEventId: string }
  | { readonly kind: 'subagent'; readonly turnId: string; readonly laneId: string }

export const selectionKey = (s: Selection): string =>
  s.kind === 'turn'
    ? s.turnId
    : s.kind === 'lane'
      ? `l:${s.laneId}`
      : s.kind === 'event'
        ? `e:${s.eventId}`
        : s.kind === 'hooks'
          ? `h:${s.firstEventId}`
          : `s:${s.turnId}:${s.laneId}`

export const selectionOfEntry = (e: Entry): Selection =>
  e.type === 'hooks'
    ? { kind: 'hooks', firstEventId: e.eventIds[0]! }
    : e.type === 'subagent'
      ? { kind: 'subagent', turnId: e.turnId, laneId: e.laneId }
      : { kind: 'event', eventId: e.eventId }

export type Entry =
  | { type: 'event'; id: string; eventId: string; kind: RowKind; ordinal: number; resultId?: string }
  | { type: 'hooks'; id: string; eventIds: string[]; count: number }
  | { type: 'compaction'; id: string; eventId: string }
  | {
      type: 'subagent'
      id: string
      turnId: string
      laneId: string
      title?: string
      eventId?: string
      resultId?: string
      ordinal?: number
      children: Entry[]
    }

interface TurnGroup {
  id: string
  turn: Turn
  entries: Entry[]
  hidden: number
}

export interface LedgerView {
  collapsed: ReadonlySet<string>
  expanded: ReadonlySet<string>
  filter: LedgerFilter
  range?: { from: number; to: number }
}

type RowBase = { key: string; selection: Selection; size: number }
export type VirtualRow = RowBase
  & (
    | { type: 'turn'; group: TurnGroup; collapsed: boolean }
    | { type: 'entry'; entry: Entry; depth: 0 | 1; expanded: boolean; lane: boolean }
    | { type: 'lane'; laneId: string; title?: string; unavailable?: true; collapsed: boolean; requests: number }
  )

const ROW_SIZE = { turn: 40, event: 36, hooks: 30, compaction: 44 } as const
const rowSize = (e: Entry) =>
  e.type === 'hooks' ? ROW_SIZE.hooks : e.type === 'compaction' ? ROW_SIZE.compaction : ROW_SIZE.event
// prettier-ignore
const ROW_KIND: Partial<Record<TraceEvent['kind'], RowKind>> = {
  user: 'user', assistant: 'reply', reasoning: 'reasoning', tool_call: 'tool',
  tool_result: 'tool', request: 'request', system: 'system', hook: 'hook', compaction: 'compaction',
}
const hookEntry = (eventId: string): Entry => ({ type: 'event', id: `e:${eventId}`, eventId, kind: 'hook', ordinal: 0 })

export const hasLedgerRow = (m: LedgerModel, e: TraceEvent): boolean => m.byId.get(e.id) === e && m.locate.has(e.id)
export const isFailedResult = (e: TraceEvent | undefined): boolean =>
  e?.kind === 'tool_result' && e.payload.isError === true
export const entryEventIds = (e: Entry): string[] =>
  e.type === 'hooks'
    ? e.eventIds
    : e.type === 'subagent'
      ? [...(e.eventId ? [e.eventId] : []), ...e.children.flatMap(entryEventIds)]
      : [e.eventId]

export function buildLedgerModel(trace: Trace) {
  const mainId = kernel.mainAgentId(trace)
  const byId = new Map(trace.events.map(e => [e.id, e]))
  const lanes = kernel.projectLanes(trace)
  const titles = new Map(lanes.flatMap(l => (l.title ? [[l.id, l.title] as const] : [])))
  const spawnOf = new Map<string, string>()
  for (const l of lanes) {
    if (l.id !== mainId && l.spawnEventId && byId.has(l.spawnEventId)) {
      spawnOf.set(l.spawnEventId, l.id)
    }
  }
  const results = kernel.pairToolResults(trace)
  // Why: store resolves only the last occurrence of an id; joining stale endpoints would mispair rows.
  const consumed = new Set<TraceEvent>()
  for (const [call, res] of results.byCall) {
    if (byId.get(call.id) === call && byId.get(res.id) === res) {
      consumed.add(res)
    }
  }
  const ordinals = new Map<string, number>()
  let next = 1
  for (const e of trace.events) {
    if (e.kind !== 'hook' && e.kind !== 'compaction' && !consumed.has(e)) {
      ordinals.set(e.id, next++)
    }
  }
  const locate = new Map<string, { turnId: string; entryId: string; parents: string[] }>()
  const entriesMap = new Map<string, Entry>()
  const hidden = kernel.hiddenAfterCompaction(trace)

  function entriesOf(events: TraceEvent[], turnId: string, parents: string[]): Entry[] {
    const out: Entry[] = []
    for (const row of kernel.foldHookRuns(events)) {
      if (row.type === 'hooks') {
        const id = `h:${row.eventIds[0]}`
        const hooks: Entry = { type: 'hooks', id, eventIds: row.eventIds, count: row.count }
        out.push(hooks)
        entriesMap.set(id, hooks)
        for (const eid of row.eventIds) {
          locate.set(eid, { turnId, entryId: `e:${eid}`, parents: [...parents, id] })
          entriesMap.set(`e:${eid}`, hookEntry(eid))
        }
        continue
      }
      const ev = byId.get(row.eventId)!
      if (consumed.has(ev)) {
        continue
      }
      const id = `e:${ev.id}`
      const place = { turnId, entryId: id, parents }
      locate.set(ev.id, place)
      const entry: Entry =
        ev.kind === 'compaction'
          ? { type: 'compaction', id, eventId: ev.id }
          : { type: 'event', id, eventId: ev.id, kind: ROW_KIND[ev.kind] ?? 'unknown', ordinal: ordinals.get(ev.id)! }
      if (entry.type === 'event' && ev.kind === 'tool_call') {
        const res = results.byCall.get(ev)
        if (res && consumed.has(res)) {
          entry.resultId = res.id
          locate.set(res.id, place)
        }
      }
      out.push(entry)
      entriesMap.set(id, entry)
    }
    return out
  }

  let offset = 0
  const turns: TurnGroup[] = kernel.projectTurns(trace).map(turn => {
    const turnId = `t${turn.index}`
    const events = trace.events.slice(offset, offset + turn.eventIds.length)
    offset += events.length
    const main: TraceEvent[] = []
    const byLane = new Map<string, TraceEvent[]>()
    let hiddenCount = 0
    for (const e of events) {
      if (hidden.has(e.id)) {
        hiddenCount += 1
      }
      if (byId.get(e.id) !== e) {
        continue
      }
      const lane = e.agentId ?? mainId
      if (lane === mainId) {
        main.push(e)
      } else {
        const list = byLane.get(lane) ?? []
        list.push(e)
        byLane.set(lane, list)
      }
    }
    const entries = entriesOf(main, turnId, [])
    for (const [laneId, laneEvents] of byLane) {
      const id = `s:${turnId}:${laneId}`
      const children = entriesOf(laneEvents, turnId, [id])
      if (!children.length) {
        continue
      }
      const spawnAt = entries.findIndex(e => e.type === 'event' && spawnOf.get(e.eventId) === laneId)
      const spawn = spawnAt >= 0 ? entries[spawnAt] : undefined
      if (spawn?.type === 'event') {
        const entry: Entry = {
          type: 'subagent',
          id,
          turnId,
          laneId,
          title: titles.get(laneId),
          eventId: spawn.eventId,
          ordinal: spawn.ordinal,
          ...(spawn.resultId ? { resultId: spawn.resultId } : {}),
          children,
        }
        entries[spawnAt] = entry
        entriesMap.set(id, entry)
        locate.set(spawn.eventId, { turnId, entryId: id, parents: [] })
        if (spawn.resultId) {
          locate.set(spawn.resultId, { turnId, entryId: id, parents: [] })
        }
        continue
      }
      const firstSeq = laneEvents[0]!.seq
      const at = entries.findIndex(e => byId.get(entryEventIds(e)[0]!)!.seq > firstSeq)
      const entry: Entry = { type: 'subagent', id, turnId, laneId, title: titles.get(laneId), children }
      entries.splice(at < 0 ? entries.length : at, 0, entry)
      entriesMap.set(id, entry)
    }
    return { id: turnId, turn, entries, hidden: hiddenCount }
  })

  const shadowed = new Map<string, { count: number; from?: number; to?: number }>()
  for (const e of trace.events) {
    if (!e.shadowedBy) {
      continue
    }
    const st = shadowed.get(e.shadowedBy) ?? { count: 0 }
    st.count += 1
    const ord = ordinals.get(e.id)
    if (ord !== undefined) {
      st.from = Math.min(st.from ?? ord, ord)
      st.to = Math.max(st.to ?? ord, ord)
    }
    shadowed.set(e.shadowedBy, st)
  }

  const requests = new Map<string, { entry: RequestEntry; lane: AvailableTimelineLane; index: number }>()
  for (const lane of lanes) {
    if (lane.status === 'available') {
      lane.requests.forEach((entry, index) => requests.set(entry.id, { entry, lane, index }))
    }
  }
  return { trace, turns, lanes, byId, ordinals, locate, hidden, results, requests, entries: entriesMap, shadowed }
}

export type LedgerModel = ReturnType<typeof buildLedgerModel>

export function entryMatches(entry: Entry, model: LedgerModel, view: LedgerView): boolean {
  if (entry.type === 'subagent') {
    const spawn = entry.eventId ? model.entries.get(`e:${entry.eventId}`) : undefined
    return (
      (spawn !== undefined && entryMatches(spawn, model, view))
      || entry.children.some(c => entryMatches(c, model, view))
    )
  }
  if (!entryEventIds(entry).some(id => inRange(model.byId.get(id)!.ts, view.range))) {
    return false
  }
  if (view.filter === 'all') {
    return true
  }
  if (entry.type !== 'event') {
    return false
  }
  if (view.filter === 'requests') {
    return entry.kind === 'request'
  }
  if (view.filter === 'tools') {
    return entry.kind === 'tool'
  }
  return (
    entry.kind === 'tool'
    && (isFailedResult(entry.resultId ? model.byId.get(entry.resultId) : undefined)
      || isFailedResult(model.byId.get(entry.eventId)))
  )
}

function pushEntry(
  out: VirtualRow[],
  entry: Entry,
  depth: 0 | 1,
  lane: boolean,
  model: LedgerModel,
  view: LedgerView,
): void {
  if (!entryMatches(entry, model, view)) {
    return
  }
  const expanded = view.expanded.has(entry.id) || (view.filter !== 'all' && entry.type === 'subagent')
  out.push({
    key: entry.id,
    selection: selectionOfEntry(entry),
    type: 'entry',
    entry,
    depth,
    expanded,
    lane,
    size: rowSize(entry),
  })
  if (!expanded) {
    return
  }
  if (entry.type === 'subagent') {
    for (const child of entry.children) {
      pushEntry(out, child, 1, true, model, view)
    }
  } else if (entry.type === 'hooks') {
    for (const eid of entry.eventIds) {
      const hook = hookEntry(eid)
      if (entryMatches(hook, model, view)) {
        out.push({
          key: hook.id,
          selection: selectionOfEntry(hook),
          type: 'entry',
          entry: hook,
          depth: 1,
          expanded: false,
          lane,
          size: ROW_SIZE.event,
        })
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
  view: LedgerView,
): void {
  const rows: VirtualRow[] = []
  for (const entry of entries) {
    pushEntry(rows, entry, 0, false, model, view)
  }
  if ((view.filter !== 'all' || view.range !== undefined) && !rows.length) {
    return
  }
  out.push(header)
  if (!collapsed) {
    for (const row of rows) {
      out.push(row)
    }
  }
}

export function flattenLedger(model: LedgerModel, view: LedgerView): VirtualRow[] {
  const out: VirtualRow[] = []
  for (const group of model.turns) {
    const collapsed = view.collapsed.has(group.id)
    pushGroup(
      out,
      {
        key: group.id,
        selection: { kind: 'turn', turnId: group.id },
        type: 'turn',
        group,
        collapsed,
        size: ROW_SIZE.turn,
      },
      group.entries,
      collapsed,
      model,
      view,
    )
  }
  return out
}

export function flattenLanes(model: LedgerModel, view: LedgerView): VirtualRow[] {
  const out: VirtualRow[] = []
  const byLane = new Map<string, Entry[]>()
  const mainId = kernel.mainAgentId(model.trace)
  const add = (entry: Entry): void => {
    if (entry.type === 'subagent') {
      const spawn = entry.eventId ? model.entries.get(`e:${entry.eventId}`) : undefined
      if (spawn) {
        add(spawn)
      }
      entry.children.forEach(add)
      return
    }
    const laneId = model.byId.get(entryEventIds(entry)[0]!)?.agentId ?? mainId
    const list = byLane.get(laneId) ?? []
    list.push(entry)
    byLane.set(laneId, list)
  }
  model.turns.forEach(t => t.entries.forEach(add))
  for (const lane of model.lanes) {
    const key = `l:${lane.id}`
    const collapsed = view.collapsed.has(key)
    const header: VirtualRow = {
      key,
      selection: { kind: 'lane', laneId: lane.id },
      type: 'lane',
      laneId: lane.id,
      title: lane.title,
      ...(lane.status === 'unavailable' ? { unavailable: true as const } : {}),
      collapsed,
      requests: lane.status === 'available' ? lane.requests.length : 0,
      size: ROW_SIZE.turn,
    }
    pushGroup(out, header, byLane.get(lane.id) ?? [], collapsed, model, view)
  }
  return out
}

export const moveSelection = (count: number, current: number, delta: number): number =>
  count === 0 ? -1 : current < 0 ? (delta < 0 ? count - 1 : 0) : Math.min(count - 1, Math.max(0, current + delta))

export const countEvents = (trace: Trace, range?: { from: number; to: number }): number =>
  range ? trace.events.filter(e => inRange(e.ts, range)).length : trace.events.length

export function anchorIndex(rows: readonly VirtualRow[], model: LedgerModel, key: string | undefined): number {
  if (!key) {
    return -1
  }
  const at = rows.findIndex(r => r.key === key)
  if (at >= 0) {
    return at
  }
  const entry = model.entries.get(key)
  const eventId = entry ? entryEventIds(entry)[0] : undefined
  if (!eventId) {
    return -1
  }
  const turnId = model.locate.get(eventId)?.turnId
  const turnAt = turnId !== undefined ? rows.findIndex(r => r.key === turnId) : -1
  return turnAt >= 0
    ? turnAt
    : rows.findIndex(r => r.key === `l:${model.byId.get(eventId)?.agentId ?? kernel.mainAgentId(model.trace)}`)
}
