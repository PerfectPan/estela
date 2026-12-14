import type {
  ContextSlot,
  ContextSlotName,
  ContextTokens,
  EventOf,
  EventSlot,
  PromptSlot,
  ReconstructResult,
  Trace,
  TraceEvent,
} from '../schema/index.ts'
import {
  isPrompt,
  laneOf,
  latestSnapshot,
  mainAgentId,
  promptSnapshot,
  recordUserStart,
  requestUsage,
  shadowedIn,
  snapshotHasSystemPrompt,
  snapshotHasTools,
  snapshotToolsEmpty,
} from '../trace/lanes.ts'

const MESSAGE_KINDS = new Set<TraceEvent['kind']>(['user', 'assistant', 'reasoning', 'tool_call', 'tool_result'])
const ALL_SLOTS: ContextSlotName[] = ['system', 'tools', 'summary', 'messages', 'currentTurn']

const eventSlot = (name: EventSlot['name'], recorded: boolean, eventIds: string[]): EventSlot =>
  !recorded
    ? { name, status: 'unavailable' }
    : eventIds.length > 0
      ? { name, status: 'present', eventIds }
      : { name, status: 'empty' }

const promptSlot = (name: PromptSlot['name'], recorded: boolean, snap?: TraceEvent, empty = false): PromptSlot =>
  !recorded
    ? { name, status: 'unavailable' }
    : snap
      ? { name, status: empty ? 'empty' : 'present', recordedBy: snap.id }
      : { name, status: empty ? 'empty' : 'present' }

export function reconstruct(trace: Trace, eventId: string): ReconstructResult {
  const index = trace.events.findIndex(e => e.id === eventId)
  if (index < 0) {
    return { eventId, completeness: 'unavailable', unavailable: ['event'] }
  }
  const [mainId, target] = [mainAgentId(trace), trace.events[index]!]
  const lane = laneOf(target, mainId)
  const prefix = trace.events.slice(0, index + 1).filter(e => laneOf(e, mainId) === lane)
  const hidden = shadowedIn(prefix)
  const visible = prefix.filter(e => !hidden.has(e.id))

  const snaps = trace.events.map(promptSnapshot).filter(s => s !== undefined)
  const sysSnap = snaps.some(snapshotHasSystemPrompt) ? latestSnapshot(prefix, snapshotHasSystemPrompt) : null
  const toolsSnap = snaps.some(snapshotHasTools) ? latestSnapshot(prefix, snapshotHasTools) : null
  const tools = trace.session.tools
  const sysRec =
    trace.capabilities.includes('systemPrompt')
    && Boolean(lane === mainId ? trace.session.systemPrompt : trace.agents.find(a => a.id === lane)?.systemPrompt)

  const summaries = new Set<string>()
  for (const e of prefix) {
    if (e.kind === 'compaction') {
      summaries.add(e.id)
      if (e.payload.summaryEventId) {
        summaries.add(e.payload.summaryEventId)
      }
    } else if (e.kind === 'user' && e.payload.compactSummary === true) {
      summaries.add(e.id)
    }
  }
  let start = lane === mainId ? -1 : 0
  for (let i = visible.length - 1; i >= 0; i--) {
    if (isPrompt(visible[i]!)) {
      start = recordUserStart(visible, i)
      break
    }
  }
  const [summary, messages, current]: [string[], string[], string[]] = [[], [], []]
  visible.forEach((e, pos) => {
    if (summaries.has(e.id)) {
      summary.push(e.id)
    } else if (MESSAGE_KINDS.has(e.kind)) {
      ;(start >= 0 && pos >= start ? current : messages).push(e.id)
    }
  })

  const slots: ContextSlot[] = [
    sysSnap === null ? promptSlot('system', sysRec) : promptSlot('system', sysSnap !== undefined, sysSnap),
    toolsSnap === null
      ? promptSlot('tools', tools != null, undefined, Array.isArray(tools) && tools.length === 0)
      : promptSlot(
          'tools',
          toolsSnap !== undefined,
          toolsSnap,
          toolsSnap !== undefined && snapshotToolsEmpty(promptSnapshot(toolsSnap)),
        ),
    eventSlot(
      'summary',
      trace.capabilities.includes('compaction') || prefix.some(e => e.kind === 'compaction'),
      summary,
    ),
    eventSlot('messages', true, messages),
    eventSlot('currentTurn', true, current),
  ]

  let comp: EventOf<'compaction'> | undefined
  for (let i = index - 1; i >= 0; i--) {
    const e = trace.events[i]!
    if (laneOf(e, mainId) === lane && (e.kind === 'request' || e.kind === 'compaction')) {
      comp = e.kind === 'compaction' ? e : undefined
      break
    }
  }
  const tokens: ContextTokens[] = []
  if (target.kind === 'request') {
    const { inputTokens } = requestUsage(target)
    if (inputTokens !== undefined) {
      tokens.push({ slots: [...ALL_SLOTS], tokens: inputTokens, from: 'request.inputTokens' })
    }
    if (comp?.payload.postTokens !== undefined) {
      tokens.push({
        slots: ['system', 'tools', 'summary', 'messages'],
        tokens: comp.payload.postTokens,
        from: 'compaction.postTokens',
      })
    }
  }
  const unavailable = slots.filter(s => s.status === 'unavailable').map(s => s.name)
  return {
    eventId,
    completeness: unavailable.length === 0 ? 'full' : 'partial',
    visibleIds: visible.map(e => e.id),
    unavailable,
    slots,
    tokens,
    removedIds: prefix.filter(e => hidden.has(e.id)).map(e => e.id),
  }
}
