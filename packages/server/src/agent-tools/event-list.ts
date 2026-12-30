import type { TranscriptEventKind } from "@rivus/agent-kit/transcript";
import type { TraceIds } from "@rivus/estela-core";
import type { Trace, TraceEvent } from "@rivus/estela-kernel";
import { compact, mainAgentId, pairedToolNames, projectRequests, projectTurns } from "@rivus/estela-kernel";
import * as b from "./bounds.ts";
import { requestEventPositions, resolveLane, turnIndexByPosition } from "./trace-reads.ts";

export function listEvents(
  trace: Trace,
  traceId: string,
  ids: TraceIds,
  q: { turn?: number; request?: string; lane?: string; kind?: TranscriptEventKind; offset?: number; limit?: number },
  r: b.Redaction
) {
  const lane = resolveLane(ids, q.lane, traceId);
  const positions = requestEventPositions(trace);
  const reqByPos = new Map(projectRequests(trace).map((req, i) => [positions[i]!, req]));
  let reqFilter: { pos: number; requestId?: string } | undefined;
  if (q.request !== undefined) {
    const recorded = ids.findEvent(q.request) ?? b.failType(`no event ${q.request} in ${traceId}`);
    const pos = trace.events.findLastIndex((e) => e.id === recorded);
    const ev = trace.events[pos];
    if (ev?.kind !== "request") {
      throw new TypeError(`event ${q.request} is not a request in ${traceId}; estela_list_requests lists the requests`);
    }
    reqFilter = { pos, requestId: ev.requestId };
  }
  const [mainLane, turnOf, toolNames] = [
    mainAgentId(trace),
    turnIndexByPosition(projectTurns(trace)),
    pairedToolNames(trace)
  ];
  const render = ({ ev, pos }: { ev: TraceEvent; pos: number }) => {
    const cut: b.CutPath[] = [];
    const c = (v: string | undefined, key: string, max = b.FIELD_CHARS) => b.clip(v, max, [key], cut, r);
    const laneId = ev.agentId ?? mainLane;
    const head = {
      id: ids.event(ev.id),
      seq: ev.seq,
      ts: b.iso(ev.ts),
      kind: ev.kind,
      lane: ids.lane(laneId)
    };
    const meta = {
      turn: turnOf[pos],
      requestId: c(ev.requestId, "requestId"),
      shadowedBy: ev.shadowedBy === undefined ? undefined : c(ids.reference(ev.shadowedBy), "shadowedBy")
    };
    const detail = (() => {
      switch (ev.kind) {
        case "user":
        case "assistant":
          return { text: c(ev.payload.text, "text", b.PROMPT_CHARS) };
        case "reasoning":
          return { text: c(ev.payload.text, "text", b.PROMPT_CHARS), redacted: ev.payload.redacted || undefined };
        case "tool_call":
          return { name: c(ev.payload.name, "name"), callId: c(ev.payload.callId, "callId") };
        case "tool_result":
          return {
            callId: c(ev.payload.callId, "callId"),
            name: c(toolNames.get(ev), "name"),
            isError: ev.payload.isError || undefined,
            exitCode: ev.payload.exitCode
          };
        case "request": {
          const e = reqByPos.get(pos);
          return {
            model: c(e?.model ?? ev.payload.model, "model"),
            finishReason: c(ev.payload.finishReason, "finishReason"),
            inputTokens: e?.inputTokens,
            outputTokens: e?.outputTokens,
            durationMs: e?.durationMs ?? ev.payload.durationMs
          };
        }
        case "compaction":
          return { trigger: ev.payload.trigger, preTokens: ev.payload.preTokens, postTokens: ev.payload.postTokens };
        case "system":
          return { subtype: c(ev.payload.type, "subtype"), text: c(ev.payload.text, "text", b.PROMPT_CHARS) };
        case "hook":
          return {
            subtype: c(ev.payload.type, "subtype"),
            name: c(ev.payload.name, "name"),
            exitCode: ev.payload.exitCode
          };
        case "unknown":
          return { subtype: c(ev.payload.type, "subtype") };
      }
    })();
    return b.withCut(compact({ ...head, ...meta, ...detail }), cut);
  };
  const matching = trace.events.flatMap((ev, pos) =>
    (lane === undefined || (ev.agentId ?? mainLane) === lane) &&
    (q.turn === undefined || turnOf[pos] === q.turn) &&
    (!reqFilter ||
      pos === reqFilter.pos ||
      (Boolean(reqFilter.requestId) && ev.kind !== "request" && ev.requestId === reqFilter.requestId)) &&
    (q.kind === undefined || ev.kind === q.kind)
      ? [{ ev, pos }]
      : []
  );
  return b.paginate({ traceId, total: matching.length }, "events", matching, q, 50, render);
}
