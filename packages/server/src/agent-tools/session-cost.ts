import type { Trace } from '@rivus/estela-schema'
import {
  costOfEvents,
  mainAgentId,
  priceTrace,
  projectLanes,
  projectRequests,
  projectTurns,
  snapshotPricing,
  UNPRICED_REASONS,
  type CostTotal,
  type RequestCost,
  type TracePricing,
  type UnpricedReason,
} from '@rivus/estela-kernel'
import type { TraceIds } from '@rivus/estela-rpc'
import {
  FIELD_CHARS,
  iso,
  ITEM_IDS,
  jsonChars,
  pageWithin,
  put,
  putShown,
  RESULT_CHARS,
  shown,
  shrinkToFit,
  SUMMARY_LANES,
  TITLE_CHARS,
  type CutPath,
  type Redaction,
} from './bounds.ts'
import { putTurnPrompt, resolveLane, turnIndexByEvent } from './trace-reads.ts'

interface CostSharesItem {
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

interface CostSummary {
  requests: number
  priced: number
  unpricedRequests: number
  /** Sum over priced requests in USD; absent when none is priced (never 0 for unknown). */
  costUsd?: number
  /** Non-zero unpriced counts by reason; absent when every request is priced. */
  unpricedByReason?: Partial<Record<UnpricedReason, number>>
  /** Distinct unlisted model ids, at most 20; absent when none. */
  unpricedModels?: string[]
  shares?: CostSharesItem
  cacheHitRate?: number
}

interface LaneCostItem extends CostSummary {
  id: string
  title?: string
}

interface TurnCostItem extends CostSummary {
  index: number
  promptEventId?: string
  prompt?: string
  truncated?: CutPath[]
}

interface RequestCostItem {
  id: string
  ts: string
  lane: string
  turn?: number
  model?: string
  status: 'priced' | 'unpriced'
  costUsd?: number
  shares?: CostSharesItem
  unpricedReason?: UnpricedReason
  unpricedModels?: string[]
  truncated?: CutPath[]
}

interface SessionCostResult {
  traceId: string
  pricesVersion: string
  total: CostSummary
  lanes: LaneCostItem[]
  laneCount: number
  turns?: TurnCostItem[]
  turnTotal?: number
  requests?: RequestCostItem[]
  requestTotal?: number
  offset?: number
  nextOffset?: number
  truncated?: CutPath[]
}

interface SessionCostQuery {
  groupBy?: 'summary' | 'turn' | 'request'
  lane?: string
  turn?: number
  offset?: number
  limit?: number
}

const EMPTY_TOTAL: CostTotal = {
  requests: 0,
  priced: 0,
  unpriced: { 'no-usage': 0, 'incomplete-usage': 0, 'no-model': 0, 'no-price': 0 },
  unpricedModels: [],
}

function clipModels(
  models: readonly string[],
  prefix: CutPath,
  truncated: CutPath[],
  redaction: Redaction,
): string[] | undefined {
  if (models.length === 0) {
    return undefined
  }
  if (models.length > ITEM_IDS) {
    truncated.push(prefix)
  }
  return models.slice(0, ITEM_IDS).map((model, index) => {
    const clipped = shown(model, FIELD_CHARS, redaction)
    if (clipped.cut) {
      truncated.push([...prefix, index])
    }
    return clipped.text
  })
}

function formatTotal(total: CostTotal, prefix: CutPath, truncated: CutPath[], redaction: Redaction): CostSummary {
  const out: CostSummary = {
    requests: total.requests,
    priced: total.priced,
    unpricedRequests: total.requests - total.priced,
  }
  put(out, 'costUsd', total.usd)
  if (out.unpricedRequests > 0) {
    const byReason: Partial<Record<UnpricedReason, number>> = {}
    for (const reason of UNPRICED_REASONS) {
      if (total.unpriced[reason] > 0) {
        byReason[reason] = total.unpriced[reason]
      }
    }
    out.unpricedByReason = byReason
  }
  put(out, 'unpricedModels', clipModels(total.unpricedModels, [...prefix, 'unpricedModels'], truncated, redaction))
  put(out, 'shares', total.shares)
  put(out, 'cacheHitRate', total.cacheHitRate)
  return out
}

function renderRequestCost(
  request: ReturnType<typeof projectRequests>[number],
  cost: RequestCost,
  turnOf: ReadonlyMap<string, number>,
  ids: TraceIds,
  redaction: Redaction,
): RequestCostItem {
  const truncated: CutPath[] = []
  const item: RequestCostItem = {
    id: ids.event(request.id),
    ts: iso(request.ts),
    lane: ids.lane(request.agentId),
    status: cost.kind,
  }
  put(item, 'turn', turnOf.get(request.id))
  putShown(item, 'model', request.model, FIELD_CHARS, ['model'], truncated, redaction)
  if (cost.kind === 'priced') {
    item.costUsd = cost.usd
    put(item, 'shares', cost.shares)
  } else {
    item.unpricedReason = cost.reason
    put(item, 'unpricedModels', clipModels(cost.models, ['unpricedModels'], truncated, redaction))
  }
  if (truncated.length > 0) {
    item.truncated = truncated
  }
  return item
}

/**
 * List-price cost of one session at `pricing` (default: bundled LiteLLM snapshot), with session total, per-lane
 * totals, and optional paginated per-turn or per-request breakdown. Unpriced requests always name their reason; a
 * partial sum never reports missing requests as $0.
 */
export function sessionCost(
  trace: Trace,
  traceId: string,
  ids: TraceIds,
  query: SessionCostQuery,
  redaction: Redaction,
  pricing: TracePricing = snapshotPricing(),
): SessionCostResult {
  const laneFilter = resolveLane(ids, query.lane, traceId)
  const cost = priceTrace(trace, pricing)
  const projectedLanes = projectLanes(trace)
  const laneEntries = projectedLanes
    .filter(lane => (laneFilter === undefined ? cost.lanes.has(lane.id) : lane.id === laneFilter))
    .map(lane => ({ lane, total: cost.lanes.get(lane.id) ?? EMPTY_TOTAL }))

  const groupBy = query.groupBy ?? 'summary'
  const laneBudget = groupBy === 'summary' ? RESULT_CHARS : Math.floor(RESULT_CHARS / 2)

  const buildHeader = (keepLanes: number): SessionCostResult => {
    const truncated: CutPath[] = []
    const lanes: LaneCostItem[] = laneEntries.slice(0, keepLanes).map(({ lane, total }, index) => {
      const item: LaneCostItem = {
        id: ids.lane(lane.id),
        ...formatTotal(total, ['lanes', index], truncated, redaction),
      }
      putShown(item, 'title', lane.title, TITLE_CHARS, ['lanes', index, 'title'], truncated, redaction)
      return item
    })
    if (laneEntries.length > keepLanes) {
      truncated.push(['lanes'])
    }
    const result: SessionCostResult = {
      traceId,
      pricesVersion: cost.version,
      total: formatTotal(cost.total, ['total'], truncated, redaction),
      lanes,
      laneCount: laneEntries.length,
    }
    if (truncated.length > 0) {
      result.truncated = truncated
    }
    return redaction.value(result)
  }

  const header = shrinkToFit(SUMMARY_LANES, 0, buildHeader, laneBudget)

  if (groupBy === 'summary') {
    return header
  }

  const offset = query.offset ?? 0
  const limit = query.limit ?? 50
  const turns = projectTurns(trace)
  const mainLane = mainAgentId(trace)
  const byId = new Map(trace.events.map(event => [event.id, event]))

  if (groupBy === 'turn') {
    const filteredTurns = query.turn === undefined ? turns : turns.filter(turn => turn.index === query.turn)
    const base = { ...header, turns: [] as TurnCostItem[], turnTotal: filteredTurns.length, offset }
    const page = pageWithin(
      filteredTurns,
      { offset, limit },
      turn => {
        const eventIds =
          laneFilter === undefined
            ? turn.eventIds
            : turn.eventIds.filter(id => {
                const event = byId.get(id)
                return event !== undefined && (event.agentId ?? mainLane) === laneFilter
              })
        const itemTruncated: CutPath[] = []
        const item: TurnCostItem = {
          index: turn.index,
          ...formatTotal(costOfEvents(cost, eventIds), [], itemTruncated, redaction),
        }
        putTurnPrompt(item, turn, byId, ids, itemTruncated, redaction)
        if (itemTruncated.length > 0) {
          item.truncated = itemTruncated
        }
        return redaction.value(item)
      },
      jsonChars({ ...base, nextOffset: filteredTurns.length }),
    )
    const out: SessionCostResult = { ...base, turns: page.items }
    put(out, 'nextOffset', page.nextOffset)
    return out
  }

  const turnOf = turnIndexByEvent(turns)
  const filteredRequests = projectRequests(trace).filter(
    request =>
      (laneFilter === undefined || request.agentId === laneFilter)
      && (query.turn === undefined || turnOf.get(request.id) === query.turn),
  )
  const base = { ...header, requests: [] as RequestCostItem[], requestTotal: filteredRequests.length, offset }
  const page = pageWithin(
    filteredRequests,
    { offset, limit },
    request => {
      const requestCost = cost.requests.get(request.id)
      const fallback: RequestCost = {
        kind: 'unpriced',
        reason: 'no-usage',
        models: [],
        tokens: {},
        eventId: request.id,
        laneId: request.agentId,
      }
      return redaction.value(renderRequestCost(request, requestCost ?? fallback, turnOf, ids, redaction))
    },
    jsonChars({ ...base, nextOffset: filteredRequests.length }),
  )
  const out: SessionCostResult = { ...base, requests: page.items }
  put(out, 'nextOffset', page.nextOffset)
  return out
}
