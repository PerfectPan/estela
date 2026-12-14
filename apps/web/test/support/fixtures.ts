import type { SessionSummary, TranscriptEventKind } from '@rivus/agent-kit/transcript'
import type { SessionContentHit, TraceFollowEvent, TraceViewAppend, TraceViewResult } from '@rivus/estela-core'
import type { Trace, TraceEvent, TraceEventPayloads } from '@rivus/estela-kernel'
import type { LedgerView } from '@/workspace/model/ledger-model.ts'
import type { SessionDriver } from '@/workspace/model/load-session.ts'

type EvIn = Partial<Omit<TraceEvent, 'kind' | 'payload'>> & { id: string } & {
    [K in TranscriptEventKind]: { kind: K; payload: TraceEventPayloads[K] }
  }[TranscriptEventKind]

export const tick = () => new Promise(r => setTimeout(r, 0))
export const reject = (e: unknown): Promise<never> => Promise.reject(e instanceof Error ? e : new Error(String(e)))
export const noEv = () => reject('unexpected event')
const empty = { capabilities: [], agents: [], events: [], sourceFiles: ['s.jsonl'], skipped: [] }
export const baseTrace: Trace = { schema: 'estela', agent: 'claude-code', session: { id: 's' }, ...empty }

let seq = 0
export function event(input: EvIn): TraceEvent {
  const at = seq++
  return { seq: at, ts: 1000 * at, source: { file: '0', offset: 0, length: 1, line: at + 1 }, ...input }
}

export function sample(): Trace {
  seq = 0
  const events: TraceEvent[] = [
    event({ id: 'p1', kind: 'user', payload: { text: 'first' } }),
    event({ id: 'r1', kind: 'request', payload: { usage: { inputTokens: 100 } } }),
    event({ id: 'c1', kind: 'tool_call', payload: { callId: 'x1', name: 'Bash', args: { command: 'ls' } } }),
    event({ id: 'o1', kind: 'tool_result', payload: { callId: 'x1', isError: true, exitCode: 1 } }),
    event({ id: 'h1', kind: 'hook', payload: { type: 'hook_success' } }),
    event({ id: 'h2', kind: 'hook', payload: { type: 'hook_success' } }),
    event({ id: 'spawn', kind: 'tool_call', payload: { callId: 'x2', name: 'Task' } }),
    event({ id: 's1', kind: 'request', agentId: 'sub', payload: {} }),
    event({ id: 's2', kind: 'assistant', agentId: 'sub', payload: { text: 'found' } }),
    event({ id: 'spawn-out', kind: 'tool_result', payload: { callId: 'x2' } }),
    event({ id: 'k1', kind: 'compaction', payload: { preTokens: 100, postTokens: 10 } }),
    event({ id: 'p2', kind: 'user', payload: { text: 'second' } }),
    event({ id: 'r2', kind: 'request', payload: {} }),
  ]
  const agents = [{ id: 'main' }, { id: 'sub', parentId: 'main', spawnEventId: 'spawn', title: 'Explore' }]
  return { ...baseTrace, capabilities: ['requests', 'usage', 'subagents', 'hooks', 'compaction'], agents, events }
}

const emptySet: ReadonlySet<string> = new Set()
export const view = (p?: Partial<LedgerView>): LedgerView => ({
  collapsed: emptySet,
  expanded: emptySet,
  filter: 'all',
  ...p,
})
const baseHit = { kind: 'assistant' as const, position: 1, ts: 42, offset: 0, length: 12, match: 'reply', after: '' }
export const hitOf = (traceId: string, p?: Partial<SessionContentHit>): SessionContentHit => ({
  traceId,
  ...baseHit,
  before: `${traceId} `,
  ...p,
})

const fHead = { kind: 'full' as const, bytes: 100 }
export const fullView = (
  t = sample(),
  id = 'r',
  rev?: number,
  summary: SessionSummary = { turns: 1 },
): TraceViewResult => ({ ...fHead, traceId: id, trace: t, summary, ...(rev !== undefined ? { revision: rev } : {}) })

const aHead = { kind: 'append' as const, bytes: 120 }
export const appendOf = (
  b: Trace,
  baseRev: number,
  rev: number,
  events: TraceEvent[],
  id = 'r',
  sum?: SessionSummary,
): TraceViewAppend => {
  const { session, agents, skipped, sourceFiles = [], view: v } = b
  return {
    ...aHead,
    traceId: id,
    baseRevision: baseRev,
    revision: rev,
    events,
    session,
    agents,
    skipped,
    sourceFiles,
    view: v,
    summary: sum ?? { turns: rev },
  }
}

const defDrv: SessionDriver = {
  status: 'connected',
  onStatus: () => () => {},
  open: async () => fullView(baseTrace),
  event: noEv,
  follow: { kind: 'none' },
  bindRevision: true,
}
export const driverOf = (o?: Partial<SessionDriver>): SessionDriver => ({ ...defDrv, ...o })

export function followQueue() {
  const q: TraceFollowEvent[] = []
  let [wake, done, cancels]: [(() => void) | undefined, boolean, number] = [undefined, false, 0]
  const ping = () => (wake?.(), (wake = undefined))
  return {
    push: (item: TraceFollowEvent) => (q.push(item), ping()),
    cancels: () => cancels,
    stream: () => ({
      cancel: () => ((cancels += 1), (done = true), ping()),
      async *[Symbol.asyncIterator]() {
        while (!done || q.length > 0) {
          if (q.length > 0) {
            yield q.shift()!
          } else {
            await new Promise<void>(r => (wake = r))
          }
        }
      },
    }),
  }
}
