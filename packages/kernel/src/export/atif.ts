import type { EventOf, Trace, TraceEvent } from '../schema/index.ts'
import { isPlainObject } from 'es-toolkit'
import { priceTrace, type CostTotal, type TracePricing } from '../cost/price-trace.ts'
import { laneIds, laneOf, mainAgentId, promptSnapshot, shadowedIn } from '../trace/lanes.ts'
import { compact, sumDefined } from '../utils.ts'

export const ATIF_SCHEMA_VERSION = 'ATIF-v1.8' as const

type Obj = Record<string, unknown>
export type AtifAgent = { name: string; version: string; model_name?: string; tool_definitions?: Obj[] }
export type AtifToolCall = {
  tool_call_id: string
  function_name: string
  arguments: Obj
  extra?: { estela?: { title?: string } }
}
export type AtifSubagentRef = { trajectory_id: string; trajectory_path?: string; session_id?: string }
export type AtifObservationResult = {
  source_call_id?: string
  content?: string
  subagent_trajectory_ref?: AtifSubagentRef[]
  extra?: { estela?: { isError?: boolean; exitCode?: number; orphan?: boolean } }
}
export type AtifObservation = { results: AtifObservationResult[] }
type EstelaMetrics = Partial<
  Record<'modelCalls' | 'totalTokens' | 'cacheWriteTokens' | 'cacheWrite1hTokens' | 'reasoningTokens', number>
    & Record<'responseId' | 'granularity', string>
>
export type AtifMetrics = Partial<
  Record<'prompt_tokens' | 'completion_tokens' | 'cached_tokens' | 'cost_usd', number>
> & {
  extra?: { estela?: EstelaMetrics }
}
type RootExtras = {
  hooks?: Obj[]
  unknown?: { type: string }[]
  turnDurationsMs?: number[]
  snapshotEventIds?: string[]
}
type TraceExtras = RootExtras & {
  eventIds: string[]
  requestId?: string
  flags?: string[]
  turnDurationMs?: number
  compaction?: { trigger?: string; preTokens?: number; postTokens?: number }
  systemType?: string
}
export type AtifStep = {
  step_id: number
  timestamp?: string
  source: 'system' | 'user' | 'agent'
  model_name?: string
  message: string
  reasoning_content?: string
  tool_calls?: AtifToolCall[]
  observation?: AtifObservation
  metrics?: AtifMetrics
  is_copied_context?: boolean
  llm_call_count?: number
  extra?: { context_management?: { type: string; boundary: string }; estela?: TraceExtras }
}
export type AtifFinalMetrics = Partial<
  Record<
    'total_prompt_tokens' | 'total_completion_tokens' | 'total_cached_tokens' | 'total_cost_usd' | 'total_steps',
    number
  >
>
export type AtifTrajectory = {
  schema_version: typeof ATIF_SCHEMA_VERSION
  session_id?: string
  trajectory_id?: string
  agent: AtifAgent
  steps: AtifStep[]
  notes?: string
  final_metrics?: AtifFinalMetrics
  extra?: {
    estela?: RootExtras & {
      capabilities?: string[]
      skipped?: { reason: string; count: number }[]
      pricing?: { version: string; unpricedRequests: number }
    }
  }
  subagent_trajectories?: AtifTrajectory[]
}

type AgentDraft = {
  source: 'agent'
  events: TraceEvent[]
  texts: string[]
  reasoning: string[]
  toolCalls: AtifToolCall[]
  callIds: Set<string>
  results: AtifObservationResult[]
  request?: EventOf<'request'>
  extras: TraceExtras
}
type StepDraft =
  | { source: 'system'; text: string; results: AtifObservationResult[]; extras: TraceExtras }
  | { source: 'user'; event: EventOf<'user'>; text: string; results: AtifObservationResult[]; extras: TraceExtras }
  | AgentDraft
type LaneBuild = { drafts: StepDraft[]; compactionSeqs: number[]; rootExtras: RootExtras }

const AGENT_KINDS = new Set<TraceEvent['kind']>(['assistant', 'reasoning', 'tool_call', 'tool_result', 'request'])
const USER_FLAGS = ['meta', 'compactSummary', 'command', 'injected', 'continued'] as const
const BASE_NOTES =
  'Exported from an Estela canonical trace (https://github.com/PerfectPan/estela). Each step lists its canonical event ids in extra.estela.eventIds. Events a compaction removed are not steps; steps kept across a compaction boundary are marked is_copied_context.'
const COST_NOTES =
  ' cost_usd is the list price of the recorded tokens at the price table extra.estela.pricing names (on the root trajectory), not an amount billed; total_cost_usd appears only when every request is priced.'

const strOf = (v: unknown) => (typeof v === 'string' ? v : undefined)
const nonEmpty = <T extends object>(o: T) => (Object.keys(o).length ? o : undefined)
const sysDraft = (text: string, extras: TraceExtras, results: AtifObservationResult[] = []): StepDraft => ({
  source: 'system',
  text,
  results,
  extras: { ...extras, eventIds: [...extras.eventIds] },
})

function metricsOf(req: EventOf<'request'> | undefined, cost_usd: number | undefined): AtifMetrics | undefined {
  if (!req) {
    return undefined
  }
  const { usage: u, responseId, modelCalls, granularity } = req.payload
  const { totalTokens, cacheWriteTokens, cacheWrite1hTokens, reasoningTokens } = u ?? {}
  const estela = nonEmpty(
    compact({
      responseId,
      modelCalls,
      granularity,
      totalTokens,
      cacheWriteTokens,
      cacheWrite1hTokens,
      reasoningTokens,
    }),
  )
  const extra = estela ? { estela } : undefined
  if (u?.inputTokens === undefined && u?.outputTokens === undefined && u?.cacheReadTokens === undefined && !extra) {
    return undefined
  }
  return compact({
    prompt_tokens: u?.inputTokens,
    completion_tokens: u?.outputTokens,
    cached_tokens: u?.cacheReadTokens,
    cost_usd,
    extra,
  })
}

export function toAtif(trace: Trace, options: { pricing?: TracePricing } = {}): AtifTrajectory {
  const [mainId, hidden, byId, ids] = [
    mainAgentId(trace),
    shadowedIn(trace.events),
    new Map(trace.events.map(e => [e.id, e])),
    laneIds(trace),
  ]
  const traceCost = options.pricing ? priceTrace(trace, options.pricing) : undefined

  function buildLane(laneId: string): LaneBuild {
    const build: LaneBuild = { drafts: [], compactionSeqs: [], rootExtras: {} }
    let open: AgentDraft | undefined
    const dest = () => (open ? open.extras : build.rootExtras)
    const openAgent = (requestId?: string): AgentDraft => {
      const d: AgentDraft = {
        source: 'agent',
        events: [],
        texts: [],
        reasoning: [],
        toolCalls: [],
        callIds: new Set(),
        results: [],
        extras: compact({ eventIds: [] as string[], requestId }),
      }
      build.drafts.push(d)
      return d
    }
    let lastSys = laneId === mainId ? trace.session.systemPrompt : trace.agents.find(a => a.id === laneId)?.systemPrompt
    if (lastSys) {
      build.drafts.push(sysDraft(lastSys, { eventIds: [] }))
    }
    for (const e of trace.events) {
      if (laneOf(e, mainId) !== laneId || hidden.has(e.id)) {
        continue
      }
      if (e.kind === 'user') {
        open = undefined
        const flags = USER_FLAGS.filter(f => e.payload[f] === true)
        const extras = compact({ eventIds: [e.id], flags: flags.length ? [...flags] : undefined })
        build.drafts.push({ source: 'user', event: e, text: strOf(e.payload.text) ?? '', results: [], extras })
      } else if (e.kind === 'system') {
        const snap = promptSnapshot(e)
        if (snap) {
          const ref = snap.systemPromptSameAs !== undefined ? byId.get(snap.systemPromptSameAs) : undefined
          const text = snap.systemPrompt ?? (ref ? promptSnapshot(ref)?.systemPrompt : undefined)
          if (text !== undefined && text !== lastSys) {
            ;[lastSys, open] = [text, undefined]
            build.drafts.push(sysDraft(text, { eventIds: [e.id] }))
          } else {
            ;(dest().snapshotEventIds ??= []).push(e.id)
          }
        } else if (typeof e.payload.text === 'string') {
          ;[lastSys, open] = [e.payload.text, undefined]
          build.drafts.push(sysDraft(e.payload.text, compact({ eventIds: [e.id], systemType: e.payload.type })))
        } else if (e.payload.type === 'turn_duration' && e.payload.durationMs !== undefined) {
          if (open) {
            open.extras.turnDurationMs = e.payload.durationMs
          } else {
            ;(build.rootExtras.turnDurationsMs ??= []).push(e.payload.durationMs)
          }
        } else {
          ;(dest().unknown ??= []).push({ type: e.payload.type ?? 'system' })
        }
      } else if (e.kind === 'compaction') {
        open = undefined
        build.compactionSeqs.push(e.seq)
        const { trigger, preTokens, postTokens, summaryEventId } = e.payload
        const sum = summaryEventId !== undefined ? byId.get(summaryEventId) : undefined
        const sumText = sum?.kind === 'user' ? strOf(sum.payload.text) : undefined
        const compaction = nonEmpty(compact({ trigger, preTokens, postTokens }))
        const results = sumText !== undefined ? [{ content: sumText }] : []
        build.drafts.push(
          sysDraft(sumText ?? 'Context compaction performed', compact({ eventIds: [e.id], compaction }), results),
        )
      } else if (!AGENT_KINDS.has(e.kind)) {
        if (e.kind === 'hook') {
          ;(dest().hooks ??= []).push(e.payload)
        } else {
          ;(dest().unknown ??= []).push({ type: e.kind === 'unknown' ? e.payload.type : e.kind })
        }
      } else if (e.kind === 'tool_result') {
        const { callId, output, isError, exitCode, orphan } = e.payload
        const owner = build.drafts.find((d): d is AgentDraft => d.source === 'agent' && d.callIds.has(callId))
        const flags = nonEmpty(compact({ isError, exitCode, orphan }))
        const content = output === undefined ? undefined : (strOf(output) ?? JSON.stringify(output))
        const d = owner ?? (open ??= openAgent())
        d.results.push(
          compact({
            source_call_id: owner ? callId : undefined,
            content,
            extra: flags ? { estela: flags } : undefined,
          }),
        )
        d.extras.eventIds.push(e.id)
        if (!owner) {
          d.events.push(e)
        }
      } else {
        const cur =
          open
          && (open.extras.requestId === e.requestId
            || (open.extras.requestId === undefined && e.requestId !== undefined))
            ? open
            : (open = openAgent(e.requestId))
        cur.extras.requestId ??= e.requestId
        cur.events.push(e)
        cur.extras.eventIds.push(e.id)
        if (e.kind === 'request') {
          cur.request = e
        } else if (e.kind === 'assistant' && typeof e.payload.text === 'string') {
          cur.texts.push(e.payload.text)
        } else if (e.kind === 'reasoning' && typeof e.payload.text === 'string') {
          cur.reasoning.push(e.payload.text)
        } else if (e.kind === 'tool_call') {
          const { callId, name, args, title } = e.payload
          const argumentsObj: Obj = args === undefined ? {} : isPlainObject(args) ? args : { input: args }
          const extra = title !== undefined ? { estela: { title } } : undefined
          cur.toolCalls.push(compact({ tool_call_id: callId, function_name: name, arguments: argumentsObj, extra }))
          cur.callIds.add(callId)
        }
      }
    }
    return build
  }

  function finish(build: LaneBuild, laneId: string, embedded: boolean, total?: CostTotal): AtifTrajectory {
    if (!build.drafts.length) {
      const prompt = laneId === mainId ? trace.session.systemPrompt : undefined
      if (prompt === undefined) {
        throw new Error(
          'No events an ATIF step can come from: the trace records no user, agent, or system-prompt content',
        )
      }
      build.drafts.push(sysDraft(prompt, { eventIds: [] }))
    }
    const models = new Set(
      build.drafts.flatMap(d => (d.source === 'agent' && d.request?.payload.model ? [d.request.payload.model] : [])),
    )
    const rawTools = laneId === mainId ? trace.session.tools : undefined
    const tool_definitions =
      Array.isArray(rawTools) && rawTools.length && rawTools.every(isPlainObject) ? rawTools : undefined
    const agent: AtifAgent = compact({
      name: trace.agent,
      version: trace.agentVersion ?? 'unknown',
      model_name: models.size === 1 ? [...models][0] : undefined,
      tool_definitions,
    })
    const steps: AtifStep[] = build.drafts.map((d, i) => {
      const evs = d.source === 'agent' ? d.events : d.source === 'user' ? [d.event] : []
      const lastSeq = evs.length ? Math.max(...evs.map(e => e.seq)) : -1
      const req = d.source === 'agent' ? d.request : undefined
      const price = req ? traceCost?.requests.get(req.id) : undefined
      const [gran, model] = [req?.payload.granularity, req?.payload.model]
      const { results } = d
      const cm = d.extras.compaction ? { type: 'compaction', boundary: 'replace' } : undefined
      const extra =
        Object.keys(d.extras).length || cm ? compact({ context_management: cm, estela: { ...d.extras } }) : undefined
      return compact({
        step_id: i + 1,
        timestamp: evs.length ? new Date(evs[0]!.ts).toISOString() : undefined,
        source: d.source,
        model_name: model !== undefined && model !== agent.model_name ? model : undefined,
        message: d.source === 'agent' ? d.texts.join('\n\n') : d.text,
        reasoning_content: d.source === 'agent' ? d.reasoning.filter(Boolean).join('\n\n') || undefined : undefined,
        tool_calls: d.source === 'agent' && d.toolCalls.length ? d.toolCalls : undefined,
        observation: results.length ? { results } : undefined,
        metrics: metricsOf(req, price?.kind === 'priced' ? price.usd : undefined),
        is_copied_context: (evs.length > 0 && build.compactionSeqs.some(seq => seq > lastSeq)) || undefined,
        llm_call_count: gran === 'turn' || gran === 'session' ? req?.payload.modelCalls : undefined,
        extra,
      })
    })
    const skipped = new Map<string, number>()
    trace.skipped.forEach(entry => skipped.set(entry.reason, (skipped.get(entry.reason) ?? 0) + 1))
    const pricing = traceCost
      ? { version: traceCost.version, unpricedRequests: (total?.requests ?? 0) - (total?.priced ?? 0) }
      : undefined
    const estelaExtra = compact({
      capabilities: [...trace.capabilities],
      skipped: [...skipped].map(([reason, count]) => ({ reason, count })),
      ...build.rootExtras,
      pricing,
    })
    return compact({
      schema_version: ATIF_SCHEMA_VERSION,
      session_id: trace.session.id,
      trajectory_id: embedded ? laneId : undefined,
      agent,
      steps,
      notes: traceCost ? BASE_NOTES + COST_NOTES : BASE_NOTES,
      final_metrics: compact({
        total_prompt_tokens: sumDefined(steps.map(s => s.metrics?.prompt_tokens)),
        total_completion_tokens: sumDefined(steps.map(s => s.metrics?.completion_tokens)),
        total_cached_tokens: sumDefined(steps.map(s => s.metrics?.cached_tokens)),
        total_cost_usd: total?.status === 'priced' && total.priced === total.requests ? total.usd : undefined,
        total_steps: steps.length,
      }),
      extra: laneId === mainId ? { estela: estelaExtra } : undefined,
    })
  }

  const builds = new Map(ids.map(id => [id, buildLane(id)]))
  const embedded = new Set(ids.filter(id => id !== mainId && builds.get(id)!.drafts.length > 0))
  const spawnDrafts = [...builds.values()].flatMap(b => b.drafts).filter(d => d.source !== 'system')
  for (const lane of trace.agents) {
    if (!lane.parentId || !lane.spawnEventId || !embedded.has(lane.id)) {
      continue
    }
    const draft = spawnDrafts.find(d =>
      d.source === 'user' ? d.event.id === lane.spawnEventId : d.events.some(e => e.id === lane.spawnEventId),
    )
    const spawn =
      draft === undefined
        ? undefined
        : draft.source === 'user'
          ? draft.event
          : draft.events.find(e => e.id === lane.spawnEventId)
    if (draft && spawn) {
      const source_call_id = spawn.kind === 'tool_call' ? spawn.payload.callId : undefined
      draft.results.push(
        compact({
          source_call_id,
          subagent_trajectory_ref: [{ trajectory_id: lane.id, session_id: trace.session.id }],
        }),
      )
    }
  }
  const subagents = ids
    .filter(id => embedded.has(id))
    .map(id => finish(builds.get(id)!, id, true, traceCost?.lanes.get(id)))
  const root = finish(builds.get(mainId)!, mainId, false, traceCost?.total)
  if (subagents.length) {
    root.subagent_trajectories = subagents
  }
  return root
}
