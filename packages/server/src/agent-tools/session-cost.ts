import type { TraceIds } from "@rivus/estela-core";
import type { CostTotal, RequestCost, Trace, TracePricing, UnpricedReason } from "@rivus/estela-kernel";
import * as k from "@rivus/estela-kernel";
import * as b from "./bounds.ts";
import { requestEventPositions, resolveLane, turnIndexByPosition, turnPrompt } from "./trace-reads.ts";

const EMPTY_TOTAL = k.sumCosts([]);
const clipModels = (models: readonly string[], prefix: b.CutPath, cut: b.CutPath[], r: b.Redaction) =>
  models.length === 0 ? undefined : b.clipList(models, b.ITEM_IDS, prefix, cut, r);

function formatTotal(total: CostTotal, prefix: b.CutPath, cut: b.CutPath[], r: b.Redaction) {
  const unpricedRequests = total.requests - total.priced;
  const unpricedByReason =
    unpricedRequests > 0
      ? (Object.fromEntries(
          k.UNPRICED_REASONS.filter((u) => total.unpriced[u] > 0).map((u) => [u, total.unpriced[u]])
        ) as Partial<Record<UnpricedReason, number>>)
      : undefined;
  const priced = total.status === "priced";
  const unpricedModels = clipModels(total.unpricedModels, [...prefix, "unpricedModels"], cut, r);
  return k.compact({
    requests: total.requests,
    priced: total.priced,
    unpricedRequests,
    costUsd: priced ? total.usd : undefined,
    shares: priced ? total.shares : undefined,
    unpricedByReason,
    unpricedModels,
    cacheHitRate: total.cacheHitRate
  });
}

function renderRequestCost(
  req: ReturnType<typeof k.projectRequests>[number],
  cost: RequestCost,
  turn: number | undefined,
  ids: TraceIds,
  r: b.Redaction
) {
  const cut: b.CutPath[] = [];
  const model = b.clip(req.model, b.FIELD_CHARS, ["model"], cut, r);
  const base = k.compact({ id: ids.event(req.id), ts: b.iso(req.ts), lane: ids.lane(req.agentId), turn, model });
  const extra =
    cost.kind === "priced"
      ? { status: "priced" as const, costUsd: cost.usd, shares: cost.shares }
      : {
          status: "unpriced" as const,
          unpricedReason: cost.reason,
          unpricedModels: cost.reason === "no-price" ? clipModels(cost.models, ["unpricedModels"], cut, r) : undefined
        };
  return b.withCut(k.compact({ ...base, ...extra }), cut);
}

type CostSummary = ReturnType<typeof formatTotal>;
type Header = {
  traceId: string;
  pricesVersion: string;
  total: CostSummary;
  lanes: (CostSummary & { id: string; title?: string })[];
  laneCount: number;
  truncated?: b.CutPath[];
};
type PageFields = { offset: number; nextOffset?: number };
type SessionCostResult =
  | Header
  | (Header &
      PageFields & {
        turns: (CostSummary & { index: number; promptEventId?: string; prompt?: string; truncated?: b.CutPath[] })[];
        turnTotal: number;
      })
  | (Header & PageFields & { requests: ReturnType<typeof renderRequestCost>[]; requestTotal: number });

export function sessionCost(
  trace: Trace,
  traceId: string,
  ids: TraceIds,
  query: { groupBy?: "summary" | "turn" | "request"; lane?: string; turn?: number; offset?: number; limit?: number },
  r: b.Redaction,
  pricing: TracePricing = k.snapshotPricing()
): SessionCostResult {
  const laneFilter = resolveLane(ids, query.lane, traceId);
  const cost = k.priceTrace(trace, pricing);
  const laneEntries = k
    .projectLanes(trace)
    .filter((l) => (laneFilter === undefined ? cost.lanes.has(l.id) : l.id === laneFilter))
    .map((lane) => ({ lane, total: cost.lanes.get(lane.id) ?? EMPTY_TOTAL }));
  const groupBy = query.groupBy ?? "summary";
  const header = b.shrinkToFit(
    b.SUMMARY_LANES,
    0,
    (keep) => {
      const cut: b.CutPath[] = [];
      const lanes = laneEntries.slice(0, keep).map(({ lane, total }, i) =>
        k.compact({
          id: ids.lane(lane.id),
          ...formatTotal(total, ["lanes", i], cut, r),
          title: b.clip(lane.title, b.TITLE_CHARS, ["lanes", i, "title"], cut, r)
        })
      );
      if (laneEntries.length > keep) {
        cut.push(["lanes"]);
      }
      const total = formatTotal(cost.total, ["total"], cut, r);
      return b.withCut({ traceId, pricesVersion: cost.version, total, lanes, laneCount: laneEntries.length }, cut);
    },
    groupBy === "summary" ? b.RESULT_CHARS : Math.floor(b.RESULT_CHARS / 2)
  );
  if (groupBy === "summary") {
    return header;
  }
  const turns = k.projectTurns(trace);
  const positions = requestEventPositions(trace);
  const turnOf = turnIndexByPosition(turns);
  if (groupBy === "turn") {
    const byId = new Map(trace.events.map((e) => [e.id, e]));
    const byTurn = new Map<number, RequestCost[]>();
    positions.forEach((pos, i) => {
      const rc = cost.byOrder[i]!;
      const t = turnOf[pos];
      if (t !== undefined && (laneFilter === undefined || rc.laneId === laneFilter)) {
        const list = byTurn.get(t) ?? [];
        list.push(rc);
        byTurn.set(t, list);
      }
    });
    const matched = turns
      .filter(
        (t) => (query.turn === undefined || t.index === query.turn) && (laneFilter === undefined || byTurn.has(t.index))
      )
      .map((turn) => ({ turn, costs: byTurn.get(turn.index) ?? [] }));
    return b.paginate({ ...header, turnTotal: matched.length }, "turns", matched, query, 50, ({ turn, costs }) => {
      const cut: b.CutPath[] = [];
      return b.withCut(
        { index: turn.index, ...formatTotal(k.sumCosts(costs), [], cut, r), ...turnPrompt(turn, byId, ids, cut, r) },
        cut
      );
    });
  }
  const filtered = k
    .projectRequests(trace)
    .map((request, i) => ({ request, cost: cost.byOrder[i]!, turn: turnOf[positions[i]!] }))
    .filter(
      ({ request, turn }) =>
        (laneFilter === undefined || request.agentId === laneFilter) &&
        (query.turn === undefined || turn === query.turn)
    );
  return b.paginate(
    { ...header, requestTotal: filtered.length },
    "requests",
    filtered,
    query,
    50,
    ({ request, cost: rc, turn }) => renderRequestCost(request, rc, turn, ids, r)
  );
}
