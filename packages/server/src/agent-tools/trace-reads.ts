import type { TraceIds } from "@rivus/estela-core";
import type { Trace, TraceEvent } from "@rivus/estela-kernel";
import * as k from "@rivus/estela-kernel";
import * as b from "./bounds.ts";

type NumberName = (typeof b.SUMMARY_NUMBERS)[number];

export function sessionSummary(trace: Trace, traceId: string, ids: TraceIds, r: b.Redaction) {
  const summary = k.summaryOf(k.fold(trace));
  const numbers: Partial<Record<NumberName, number>> = {};
  const unavailable: NumberName[] = [];
  b.SUMMARY_NUMBERS.forEach((n) => (summary[n] === undefined ? unavailable.push(n) : (numbers[n] = summary[n])));
  const lanes = k.projectLanes(trace);
  return b.shrinkToFit(b.SUMMARY_LANES, 0, (keep) => {
    const cut: b.CutPath[] = [];
    const shownLanes = lanes.slice(0, keep).map((l, i) => {
      const avail = l.status === "available";
      const marks = (kind: string) => (avail ? l.markers.filter((m) => m.kind === kind).length : 0);
      const parentId =
        l.parentId === undefined
          ? undefined
          : b.clip(ids.laneReference(l.parentId), b.FIELD_CHARS, ["lanes", i, "parentId"], cut, r);
      return k.compact({
        id: ids.lane(l.id),
        depth: l.depth,
        requests: avail ? l.requests.length : 0,
        failedTools: marks("failed-tool"),
        compactions: marks("compaction"),
        parentId,
        title: b.clip(l.title, b.TITLE_CHARS, ["lanes", i, "title"], cut, r),
        spawnEventId: l.spawnEventId === undefined ? undefined : ids.event(l.spawnEventId),
        unavailable: avail ? undefined : (true as const)
      });
    });
    const { title, cwd, startedAt, endedAt } = trace.session;
    const out = k.compact({
      traceId,
      agent: trace.agent,
      events: trace.events.length,
      skippedRecords: trace.skipped.reduce((n, e) => n + (e.count ?? 1), 0),
      capabilities: [...trace.capabilities],
      numbers,
      unavailable,
      lanes: shownLanes,
      laneCount: lanes.length,
      agentVersion: b.clip(trace.agentVersion, b.FIELD_CHARS, ["agentVersion"], cut, r),
      title: b.clip(title, b.TITLE_CHARS, ["title"], cut, r),
      cwd: b.clip(cwd, b.PATH_CHARS, ["cwd"], cut, r),
      startedAt: startedAt === undefined ? undefined : b.iso(startedAt),
      endedAt: endedAt === undefined ? undefined : b.iso(endedAt)
    });
    if (lanes.length > keep) {
      cut.push(["lanes"]);
    }
    return b.withCut(out, cut);
  });
}

export function turnPrompt(
  turn: ReturnType<typeof k.projectTurns>[number],
  byId: ReadonlyMap<string, TraceEvent>,
  ids: TraceIds,
  cut: b.CutPath[],
  r: b.Redaction
) {
  const id = turn.promptEventId;
  if (id === undefined) {
    return {};
  }
  const ev = byId.get(id);
  const prompt = b.clip(ev?.kind === "user" ? ev.payload.text : undefined, b.PROMPT_CHARS, ["prompt"], cut, r);
  return k.compact({ promptEventId: ids.event(id), prompt });
}

export const resolveLane = (ids: TraceIds, lane: string | undefined, traceId: string): string | undefined =>
  lane === undefined
    ? undefined
    : (ids.findLane(lane) ?? b.failType(`no lane ${lane} in ${traceId}; estela_session_summary lists the lanes`));
export const turnIndexByPosition = (turns: readonly ReturnType<typeof k.projectTurns>[number][]): number[] =>
  turns.flatMap((turn) => Array<number>(turn.eventIds.length).fill(turn.index));
export const requestEventPositions = (trace: Trace): number[] =>
  trace.events.flatMap((event, index) => (event.kind === "request" ? [index] : []));

export function listTurns(
  trace: Trace,
  traceId: string,
  ids: TraceIds,
  win: { offset?: number; limit?: number },
  r: b.Redaction
) {
  const [turns, byId] = [k.projectTurns(trace), new Map(trace.events.map((e) => [e.id, e]))];
  return b.paginate({ traceId, total: turns.length }, "turns", turns, win, 20, (turn) => {
    const events = turn.eventIds.flatMap((id) => byId.get(id) ?? []);
    const cut: b.CutPath[] = [];
    const pickIds = (pred: (e: TraceEvent) => boolean, key: string) =>
      b.firstIds(
        events.filter(pred).map((e) => e.id),
        [key],
        ids,
        cut
      );
    const { tokensPerSecond: _tps, ...totals } = turn.totals;
    const head = {
      index: turn.index,
      ...turnPrompt(turn, byId, ids, cut, r),
      start: b.iso(turn.startTs),
      end: b.iso(turn.endTs)
    };
    return b.withCut(
      k.compact({
        ...head,
        firstEventId: ids.event(turn.eventIds[0]!),
        lastEventId: ids.event(turn.eventIds.at(-1)!),
        ...totals,
        failedToolEventIds: pickIds(
          (e) => e.kind === "tool_result" && e.payload.isError === true,
          "failedToolEventIds"
        ),
        compactionEventIds: pickIds((e) => e.kind === "compaction", "compactionEventIds")
      }),
      cut
    );
  });
}

export function listRequests(
  trace: Trace,
  traceId: string,
  ids: TraceIds,
  q: { lane?: string; turn?: number; offset?: number; limit?: number },
  r: b.Redaction
) {
  const lane = resolveLane(ids, q.lane, traceId);
  const turnOf = turnIndexByPosition(k.projectTurns(trace));
  const positions = requestEventPositions(trace);
  const all = k
    .projectRequests(trace)
    .map((request, i) => ({ request, pos: positions[i]! }))
    .filter(
      ({ request, pos }) =>
        (lane === undefined || request.agentId === lane) && (q.turn === undefined || turnOf[pos] === q.turn)
    );
  return b.paginate({ traceId, total: all.length }, "requests", all, q, 50, ({ request: rq, pos }) => {
    const cut: b.CutPath[] = [];
    const ev = trace.events[pos];
    const req = ev?.kind === "request" ? ev.payload : undefined;
    const head = { id: ids.event(rq.id), ts: b.iso(rq.ts), lane: ids.lane(rq.agentId), turn: turnOf[pos] };
    const nums = { inputTokens: rq.inputTokens, outputTokens: rq.outputTokens, durationMs: rq.durationMs };
    return b.withCut(
      k.compact({
        ...head,
        model: b.clip(rq.model, b.FIELD_CHARS, ["model"], cut, r),
        ...nums,
        finishReason: b.clip(req?.finishReason, b.FIELD_CHARS, ["finishReason"], cut, r),
        granularity: req?.granularity === "request" ? undefined : req?.granularity,
        eventIds: b.firstIds(rq.eventIds, ["eventIds"], ids, cut),
        eventCount: rq.eventIds.length
      }),
      cut
    );
  });
}

/** @internal */
export type SessionSummaryResult = ReturnType<typeof sessionSummary>;
/** @internal */
export type TurnItem = ReturnType<typeof listTurns>["turns"][number];
/** @internal */
export type RequestItem = ReturnType<typeof listRequests>["requests"][number];
