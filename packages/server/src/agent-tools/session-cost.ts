import type { Trace } from '@rivus/estela-schema'
import {
  priceTrace,
  projectLanes,
  projectRequests,
  projectTurns,
  snapshotPricing,
  sumCosts,
  UNPRICED_REASONS,
  type CostTotal,
  type RequestCost,
  type TracePricing,
  type UnpricedReason,
} from '@rivus/estela-kernel'
import type { TraceIds } from '@rivus/estela-core'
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
import { putTurnPrompt, requestEventPositions, resolveLane, turnIndexByPosition } from './trace-reads.ts'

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

interface RequestCostBase {
  id: string
  ts: string
  lane: string
  turn?: number
  model?: string
  truncated?: CutPath[]
}

type RequestCostItem = RequestCostBase
  & (
    | { status: 'priced'; costUsd: number; shares?: CostSharesItem }
    | { status: 'unpriced'; unpricedReason: UnpricedReason; unpricedModels?: string[] }
  )

interface SessionCostHeader {
  traceId: string
  pricesVersion: string
  total: CostSummary
  lanes: LaneCostItem[]
  laneCount: number
  truncated?: CutPath[]
}

type SessionCostResult =
  | SessionCostHeader
  | (SessionCostHeader & { turns: TurnCostItem[]; turnTotal: number; offset: number; nextOffset?: number })
  | (SessionCostHeader & { requests: RequestCostItem[]; requestTotal: number; offset: number; nextOffset?: number })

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
  turn: number | undefined,
  ids: TraceIds,
  redaction: Redaction,
): RequestCostItem {
  const truncated: CutPath[] = []
  const base: RequestCostBase = {
    id: ids.event(request.id),
    ts: iso(request.ts),
    lane: ids.lane(request.agentId),
  }
  put(base, 'turn', turn)
  putShown(base, 'model', request.model, FIELD_CHARS, ['model'], truncated, redaction)
  if (cost.kind === 'priced') {
    const priced: RequestCostItem = { ...base, status: 'priced', costUsd: cost.usd }
    put(priced, 'shares', cost.shares)
    if (truncated.length > 0) {
      priced.truncated = truncated
    }
    return priced
  }
  const unpriced: RequestCostItem = { ...base, status: 'unpriced', unpricedReason: cost.reason }
  put(unpriced, 'unpricedModels', clipModels(cost.models, ['unpricedModels'], truncated, redaction))
  if (truncated.length > 0) {
    unpriced.truncated = truncated
  }
  return unpriced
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

  const buildHeader = (keepLanes: number): SessionCostHeader => {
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
    const result: SessionCostHeader = {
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
  const positions = requestEventPositions(trace)

  if (groupBy === 'turn') {
    const costByPos = new Map<number, RequestCost>()
    for (let index = 0; index < positions.length; index += 1) {
      costByPos.set(positions[index]!, cost.byOrder[index]!)
    }
    const byId = new Map(trace.events.map(event => [event.id, event]))
    const matchedTurns: { turn: (typeof turns)[number]; costs: RequestCost[] }[] = []
    let cursor = 0
    for (const turn of turns) {
      const end = cursor + turn.eventIds.length
      if (query.turn === undefined || turn.index === query.turn) {
        const turnCosts: RequestCost[] = []
        for (let pos = cursor; pos < end; pos += 1) {
          const requestCost = costByPos.get(pos)
          if (requestCost !== undefined && (laneFilter === undefined || requestCost.laneId === laneFilter)) {
            turnCosts.push(requestCost)
          }
        }
        // When filtering by lane, omit turns that have no requests on that lane.
        if (laneFilter === undefined || turnCosts.length > 0) {
          matchedTurns.push({ turn, costs: turnCosts })
        }
      }
      cursor = end
    }
    const base = { ...header, turns: [] as TurnCostItem[], turnTotal: matchedTurns.length, offset }
    const page = pageWithin(
      matchedTurns,
      { offset, limit },
      ({ turn, costs }) => {
        const itemTruncated: CutPath[] = []
        const item: TurnCostItem = {
          index: turn.index,
          ...formatTotal(sumCosts(costs), [], itemTruncated, redaction),
        }
        putTurnPrompt(item, turn, byId, ids, itemTruncated, redaction)
        if (itemTruncated.length > 0) {
          item.truncated = itemTruncated
        }
        return redaction.value(item)
      },
      jsonChars({ ...base, nextOffset: matchedTurns.length }),
    )
    const out: Extract<SessionCostResult, { turns: TurnCostItem[] }> = { ...base, turns: page.items }
    put(out, 'nextOffset', page.nextOffset)
    return out
  }

  const turnOf = turnIndexByPosition(turns)
  const filteredRequests = projectRequests(trace)
    .map((request, index) => ({
      request,
      cost: cost.byOrder[index]!,
      turn: turnOf[positions[index]!],
    }))
    .filter(
      ({ request, turn }) =>
        (laneFilter === undefined || request.agentId === laneFilter)
        && (query.turn === undefined || turn === query.turn),
    )
  const base = { ...header, requests: [] as RequestCostItem[], requestTotal: filteredRequests.length, offset }
  const page = pageWithin(
    filteredRequests,
    { offset, limit },
    ({ request, cost: requestCost, turn }) =>
      redaction.value(renderRequestCost(request, requestCost, turn, ids, redaction)),
    jsonChars({ ...base, nextOffset: filteredRequests.length }),
  )
  const out: Extract<SessionCostResult, { requests: RequestCostItem[] }> = { ...base, requests: page.items }
  put(out, 'nextOffset', page.nextOffset)
  return out
}
