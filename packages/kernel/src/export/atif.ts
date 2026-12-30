import type { EventOf, Trace } from "../schema/index.ts";
import type {
  AgentDraft,
  AtifObservation,
  AtifObservationResult,
  AtifSubagentRef,
  AtifToolCall,
  LaneBuild,
  Obj,
  RootExtras,
  StepDraft,
  TraceExtras
} from "./atif-lanes.ts";
import { isPlainObject } from "es-toolkit";
import { priceTrace, type CostTotal, type TracePricing } from "../cost/price-trace.ts";
import { laneIds, mainAgentId, shadowedIn } from "../trace/lanes.ts";
import { compact, isRecordedTs, sumDefined } from "../utils.ts";
import { buildLane, nonEmpty, sysDraft } from "./atif-lanes.ts";

export const ATIF_SCHEMA_VERSION = "ATIF-v1.8" as const;

export type { AtifObservation, AtifObservationResult, AtifSubagentRef, AtifToolCall };
export type AtifAgent = { name: string; version: string; model_name?: string; tool_definitions?: Obj[] };
type EstelaMetrics = Partial<
  Record<"modelCalls" | "totalTokens" | "cacheWriteTokens" | "cacheWrite1hTokens" | "reasoningTokens", number> &
    Record<"responseId" | "granularity", string>
>;
export type AtifMetrics = Partial<
  Record<"prompt_tokens" | "completion_tokens" | "cached_tokens" | "cost_usd", number>
> & {
  extra?: { estela?: EstelaMetrics };
};
export type AtifStep = {
  step_id: number;
  timestamp?: string;
  source: "system" | "user" | "agent";
  model_name?: string;
  message: string;
  reasoning_content?: string;
  tool_calls?: AtifToolCall[];
  observation?: AtifObservation;
  metrics?: AtifMetrics;
  is_copied_context?: boolean;
  llm_call_count?: number;
  extra?: { context_management?: { type: string; boundary: string }; estela?: TraceExtras };
};
export type AtifFinalMetrics = Partial<
  Record<
    "total_prompt_tokens" | "total_completion_tokens" | "total_cached_tokens" | "total_cost_usd" | "total_steps",
    number
  >
>;
export type AtifTrajectory = {
  schema_version: typeof ATIF_SCHEMA_VERSION;
  session_id?: string;
  trajectory_id?: string;
  agent: AtifAgent;
  steps: AtifStep[];
  notes?: string;
  final_metrics?: AtifFinalMetrics;
  extra?: {
    estela?: RootExtras & {
      capabilities?: string[];
      skipped?: { reason: string; count: number }[];
      pricing?: { version: string; unpricedRequests: number };
    };
  };
  subagent_trajectories?: AtifTrajectory[];
};

const BASE_NOTES =
  "Exported from an Estela canonical trace (https://github.com/PerfectPan/estela). Each step lists its canonical event ids in extra.estela.eventIds. Events a compaction removed are not steps; steps kept across a compaction boundary are marked is_copied_context.";
const COST_NOTES =
  " cost_usd is the list price of the recorded tokens at the price table extra.estela.pricing names (on the root trajectory), not an amount billed; total_cost_usd appears only when every request is priced.";

function metricsOf(req: EventOf<"request"> | undefined, cost_usd: number | undefined): AtifMetrics | undefined {
  if (!req) {
    return undefined;
  }
  const { usage: u, responseId, modelCalls, granularity } = req.payload;
  const { totalTokens, cacheWriteTokens, cacheWrite1hTokens, reasoningTokens } = u ?? {};
  const estela = nonEmpty(
    compact({
      responseId,
      modelCalls,
      granularity,
      totalTokens,
      cacheWriteTokens,
      cacheWrite1hTokens,
      reasoningTokens
    })
  );
  const extra = estela ? { estela } : undefined;
  if (u?.inputTokens === undefined && u?.outputTokens === undefined && u?.cacheReadTokens === undefined && !extra) {
    return undefined;
  }
  return compact({
    prompt_tokens: u?.inputTokens,
    completion_tokens: u?.outputTokens,
    cached_tokens: u?.cacheReadTokens,
    cost_usd,
    extra
  });
}

function buildAtifAgent(trace: Trace, mainId: string, laneId: string, drafts: readonly StepDraft[]): AtifAgent {
  const models = new Set(
    drafts.flatMap((d) => (d.source === "agent" && d.request?.payload.model ? [d.request.payload.model] : []))
  );
  const rawTools = laneId === mainId ? trace.session.tools : undefined;
  const tool_definitions =
    Array.isArray(rawTools) && rawTools.length && rawTools.every(isPlainObject) ? rawTools : undefined;
  return compact({
    name: trace.agent,
    version: trace.agentVersion ?? "unknown",
    model_name: models.size === 1 ? [...models][0] : undefined,
    tool_definitions
  });
}

function agentStepFields(
  d: AgentDraft,
  agentModel: string | undefined,
  traceCost: ReturnType<typeof priceTrace> | undefined
) {
  const req = d.request;
  const price = req ? traceCost?.requests.get(req.id) : undefined;
  const [gran, model] = [req?.payload.granularity, req?.payload.model];
  return {
    model_name: model !== undefined && model !== agentModel ? model : undefined,
    reasoning_content: d.reasoning.filter(Boolean).join("\n\n") || undefined,
    tool_calls: d.toolCalls.length ? d.toolCalls : undefined,
    metrics: metricsOf(req, price?.kind === "priced" ? price.usd : undefined),
    llm_call_count: gran === "turn" || gran === "session" ? req?.payload.modelCalls : undefined
  };
}

function toAtifStep(
  d: StepDraft,
  i: number,
  agentModel: string | undefined,
  traceCost: ReturnType<typeof priceTrace> | undefined,
  compactionSeqs: readonly number[]
): AtifStep {
  const evs = d.source === "agent" ? d.events : d.source === "user" ? [d.event] : [];
  const lastSeq = evs.length ? Math.max(...evs.map((e) => e.seq)) : -1;
  const cm = d.extras.compaction ? { type: "compaction", boundary: "replace" } : undefined;
  const extra =
    Object.keys(d.extras).length || cm ? compact({ context_management: cm, estela: { ...d.extras } }) : undefined;
  const fields = d.source === "agent" ? agentStepFields(d, agentModel, traceCost) : undefined;
  return compact({
    step_id: i + 1,
    timestamp: evs.length && isRecordedTs(evs[0]!.ts) ? new Date(evs[0]!.ts).toISOString() : undefined,
    source: d.source,
    model_name: fields?.model_name,
    message: d.source === "agent" ? d.texts.join("\n\n") : d.text,
    reasoning_content: fields?.reasoning_content,
    tool_calls: fields?.tool_calls,
    observation: d.results.length ? { results: d.results } : undefined,
    metrics: fields?.metrics,
    is_copied_context: (evs.length > 0 && compactionSeqs.some((seq) => seq > lastSeq)) || undefined,
    llm_call_count: fields?.llm_call_count,
    extra
  });
}

function finishLane(
  trace: Trace,
  mainId: string,
  traceCost: ReturnType<typeof priceTrace> | undefined,
  build: LaneBuild,
  laneId: string,
  embedded: boolean,
  total?: CostTotal
): AtifTrajectory {
  if (!build.drafts.length) {
    const prompt = laneId === mainId ? trace.session.systemPrompt : undefined;
    if (prompt === undefined) {
      throw new Error(
        "No events an ATIF step can come from: the trace records no user, agent, or system-prompt content"
      );
    }
    build.drafts.push(sysDraft(prompt, { eventIds: [] }));
  }
  const agent = buildAtifAgent(trace, mainId, laneId, build.drafts);
  const steps: AtifStep[] = build.drafts.map((d, i) =>
    toAtifStep(d, i, agent.model_name, traceCost, build.compactionSeqs)
  );
  const skipped = new Map<string, number>();
  trace.skipped.forEach((entry) => skipped.set(entry.reason, (skipped.get(entry.reason) ?? 0) + 1));
  const pricing = traceCost
    ? { version: traceCost.version, unpricedRequests: (total?.requests ?? 0) - (total?.priced ?? 0) }
    : undefined;
  const estelaExtra = compact({
    capabilities: [...trace.capabilities],
    skipped: [...skipped].map(([reason, count]) => ({ reason, count })),
    ...build.rootExtras,
    pricing
  });
  return compact({
    schema_version: ATIF_SCHEMA_VERSION,
    session_id: trace.session.id,
    trajectory_id: embedded ? laneId : undefined,
    agent,
    steps,
    notes: traceCost ? BASE_NOTES + COST_NOTES : BASE_NOTES,
    final_metrics: compact({
      total_prompt_tokens: sumDefined(steps.map((s) => s.metrics?.prompt_tokens)),
      total_completion_tokens: sumDefined(steps.map((s) => s.metrics?.completion_tokens)),
      total_cached_tokens: sumDefined(steps.map((s) => s.metrics?.cached_tokens)),
      total_cost_usd: total?.status === "priced" && total.priced === total.requests ? total.usd : undefined,
      total_steps: steps.length
    }),
    extra: laneId === mainId ? { estela: estelaExtra } : undefined
  });
}

export function toAtif(trace: Trace, options: { pricing?: TracePricing } = {}): AtifTrajectory {
  const [mainId, hidden, byId, ids] = [
    mainAgentId(trace),
    shadowedIn(trace.events),
    new Map(trace.events.map((e) => [e.id, e])),
    laneIds(trace)
  ];
  const traceCost = options.pricing ? priceTrace(trace, options.pricing) : undefined;
  const builds = new Map(ids.map((id) => [id, buildLane(trace, mainId, hidden, byId, id)]));
  const embedded = new Set(ids.filter((id) => id !== mainId && builds.get(id)!.drafts.length > 0));
  const spawnDrafts = [...builds.values()].flatMap((b) => b.drafts).filter((d) => d.source !== "system");
  for (const lane of trace.agents) {
    if (!lane.parentId || !lane.spawnEventId || !embedded.has(lane.id)) {
      continue;
    }
    const draft = spawnDrafts.find((d) =>
      d.source === "user" ? d.event.id === lane.spawnEventId : d.events.some((e) => e.id === lane.spawnEventId)
    );
    const spawn =
      draft === undefined
        ? undefined
        : draft.source === "user"
          ? draft.event
          : draft.events.find((e) => e.id === lane.spawnEventId);
    if (draft && spawn) {
      const source_call_id = spawn.kind === "tool_call" ? spawn.payload.callId : undefined;
      draft.results.push(
        compact({
          source_call_id,
          subagent_trajectory_ref: [{ trajectory_id: lane.id, session_id: trace.session.id }]
        })
      );
    }
  }
  const subagents = ids
    .filter((id) => embedded.has(id))
    .map((id) => finishLane(trace, mainId, traceCost, builds.get(id)!, id, true, traceCost?.lanes.get(id)));
  const root = finishLane(trace, mainId, traceCost, builds.get(mainId)!, mainId, false, traceCost?.total);
  if (subagents.length) {
    root.subagent_trajectories = subagents;
  }
  return root;
}
