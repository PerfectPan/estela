import type { EventOf, Trace, TraceEvent } from "../schema/index.ts";
import { isPlainObject } from "es-toolkit";
import { laneOf, promptSnapshot } from "../trace/lanes.ts";
import { compact } from "../utils.ts";

export type Obj = Record<string, unknown>;
export type AtifToolCall = {
  tool_call_id: string;
  function_name: string;
  arguments: Obj;
  extra?: { estela?: { title?: string } };
};
export type AtifSubagentRef = { trajectory_id: string; trajectory_path?: string; session_id?: string };
export type AtifObservationResult = {
  source_call_id?: string;
  content?: string;
  subagent_trajectory_ref?: AtifSubagentRef[];
  extra?: { estela?: { isError?: boolean; exitCode?: number; orphan?: boolean } };
};
export type AtifObservation = { results: AtifObservationResult[] };
export type RootExtras = {
  hooks?: Obj[];
  unknown?: { type: string }[];
  turnDurationsMs?: number[];
  snapshotEventIds?: string[];
};
export type TraceExtras = RootExtras & {
  eventIds: string[];
  requestId?: string;
  flags?: string[];
  turnDurationMs?: number;
  compaction?: { trigger?: string; preTokens?: number; postTokens?: number };
  systemType?: string;
};
export type AgentDraft = {
  source: "agent";
  events: TraceEvent[];
  texts: string[];
  reasoning: string[];
  toolCalls: AtifToolCall[];
  callIds: Set<string>;
  results: AtifObservationResult[];
  request?: EventOf<"request">;
  extras: TraceExtras;
};
export type StepDraft =
  | { source: "system"; text: string; results: AtifObservationResult[]; extras: TraceExtras }
  | { source: "user"; event: EventOf<"user">; text: string; results: AtifObservationResult[]; extras: TraceExtras }
  | AgentDraft;
export type LaneBuild = { drafts: StepDraft[]; compactionSeqs: number[]; rootExtras: RootExtras };

type LaneState = {
  build: LaneBuild;
  byId: ReadonlyMap<string, TraceEvent>;
  lastSys: string | undefined;
  open: AgentDraft | undefined;
};

const USER_FLAGS = ["meta", "compactSummary", "command", "injected", "continued"] as const;

const strOf = (v: unknown) => (typeof v === "string" ? v : undefined);
export const nonEmpty = <T extends object>(o: T) => (Object.keys(o).length ? o : undefined);
export const sysDraft = (text: string, extras: TraceExtras, results: AtifObservationResult[] = []): StepDraft => ({
  source: "system",
  text,
  results,
  extras: { ...extras, eventIds: [...extras.eventIds] }
});

const destOf = (state: LaneState): RootExtras => (state.open ? state.open.extras : state.build.rootExtras);

function openAgent(state: LaneState, requestId?: string): AgentDraft {
  const d: AgentDraft = {
    source: "agent",
    events: [],
    texts: [],
    reasoning: [],
    toolCalls: [],
    callIds: new Set(),
    results: [],
    extras: compact({ eventIds: [] as string[], requestId })
  };
  state.build.drafts.push(d);
  return d;
}

function handleUserEvent(state: LaneState, e: EventOf<"user">): void {
  state.open = undefined;
  const flags = USER_FLAGS.filter((f) => e.payload[f] === true);
  const extras = compact({ eventIds: [e.id], flags: flags.length ? [...flags] : undefined });
  state.build.drafts.push({ source: "user", event: e, text: strOf(e.payload.text) ?? "", results: [], extras });
}

function handleSystemEvent(state: LaneState, e: EventOf<"system">): void {
  const snap = promptSnapshot(e);
  if (snap) {
    const ref = snap.systemPromptSameAs !== undefined ? state.byId.get(snap.systemPromptSameAs) : undefined;
    const text = snap.systemPrompt ?? (ref ? promptSnapshot(ref)?.systemPrompt : undefined);
    if (text !== undefined && text !== state.lastSys) {
      [state.lastSys, state.open] = [text, undefined];
      state.build.drafts.push(sysDraft(text, { eventIds: [e.id] }));
    } else {
      (destOf(state).snapshotEventIds ??= []).push(e.id);
    }
  } else if (typeof e.payload.text === "string") {
    [state.lastSys, state.open] = [e.payload.text, undefined];
    state.build.drafts.push(sysDraft(e.payload.text, compact({ eventIds: [e.id], systemType: e.payload.type })));
  } else if (e.payload.type === "turn_duration" && e.payload.durationMs !== undefined) {
    if (state.open) {
      state.open.extras.turnDurationMs = e.payload.durationMs;
    } else {
      (state.build.rootExtras.turnDurationsMs ??= []).push(e.payload.durationMs);
    }
  } else {
    (destOf(state).unknown ??= []).push({ type: e.payload.type ?? "system" });
  }
}

function handleCompactionEvent(state: LaneState, e: EventOf<"compaction">): void {
  state.open = undefined;
  state.build.compactionSeqs.push(e.seq);
  const { trigger, preTokens, postTokens, summaryEventId } = e.payload;
  const sum = summaryEventId !== undefined ? state.byId.get(summaryEventId) : undefined;
  const sumText = sum?.kind === "user" ? strOf(sum.payload.text) : undefined;
  const compaction = nonEmpty(compact({ trigger, preTokens, postTokens }));
  const results = sumText !== undefined ? [{ content: sumText }] : [];
  state.build.drafts.push(
    sysDraft(sumText ?? "Context compaction performed", compact({ eventIds: [e.id], compaction }), results)
  );
}

function handleToolResultEvent(state: LaneState, e: EventOf<"tool_result">): void {
  const { callId, output, isError, exitCode, orphan } = e.payload;
  const owner = state.build.drafts.find((d): d is AgentDraft => d.source === "agent" && d.callIds.has(callId));
  const flags = nonEmpty(compact({ isError, exitCode, orphan }));
  const content = output === undefined ? undefined : (strOf(output) ?? JSON.stringify(output));
  const d = owner ?? (state.open ??= openAgent(state));
  d.results.push(
    compact({
      source_call_id: owner ? callId : undefined,
      content,
      extra: flags ? { estela: flags } : undefined
    })
  );
  d.extras.eventIds.push(e.id);
  if (!owner) {
    d.events.push(e);
  }
}

function handleAgentEvent(state: LaneState, e: EventOf<"request" | "assistant" | "reasoning" | "tool_call">): void {
  const cur =
    state.open &&
    (state.open.extras.requestId === e.requestId ||
      (state.open.extras.requestId === undefined && e.requestId !== undefined))
      ? state.open
      : (state.open = openAgent(state, e.requestId));
  cur.extras.requestId ??= e.requestId;
  cur.events.push(e);
  cur.extras.eventIds.push(e.id);
  if (e.kind === "request") {
    cur.request = e;
  } else if (e.kind === "assistant" && typeof e.payload.text === "string") {
    cur.texts.push(e.payload.text);
  } else if (e.kind === "reasoning" && typeof e.payload.text === "string") {
    cur.reasoning.push(e.payload.text);
  } else if (e.kind === "tool_call") {
    const { callId, name, args, title } = e.payload;
    const argumentsObj: Obj = args === undefined ? {} : isPlainObject(args) ? args : { input: args };
    const extra = title !== undefined ? { estela: { title } } : undefined;
    cur.toolCalls.push(compact({ tool_call_id: callId, function_name: name, arguments: argumentsObj, extra }));
    cur.callIds.add(callId);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected trace event: ${String(value)}`);
}

export function buildLane(
  trace: Trace,
  mainId: string,
  hidden: ReadonlySet<string>,
  byId: ReadonlyMap<string, TraceEvent>,
  laneId: string
): LaneBuild {
  const state: LaneState = {
    build: { drafts: [], compactionSeqs: [], rootExtras: {} },
    byId,
    lastSys: laneId === mainId ? trace.session.systemPrompt : trace.agents.find((a) => a.id === laneId)?.systemPrompt,
    open: undefined
  };
  if (state.lastSys) {
    state.build.drafts.push(sysDraft(state.lastSys, { eventIds: [] }));
  }
  for (const e of trace.events) {
    if (laneOf(e, mainId) !== laneId || hidden.has(e.id)) {
      continue;
    }
    switch (e.kind) {
      case "user":
        handleUserEvent(state, e);
        break;
      case "system":
        handleSystemEvent(state, e);
        break;
      case "compaction":
        handleCompactionEvent(state, e);
        break;
      case "tool_result":
        handleToolResultEvent(state, e);
        break;
      case "request":
      case "assistant":
      case "reasoning":
      case "tool_call":
        handleAgentEvent(state, e);
        break;
      case "hook":
        (destOf(state).hooks ??= []).push(e.payload);
        break;
      case "unknown":
        (destOf(state).unknown ??= []).push({ type: e.payload.type });
        break;
      default:
        assertNever(e);
    }
  }
  return state.build;
}
