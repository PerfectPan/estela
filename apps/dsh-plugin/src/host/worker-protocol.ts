import type { EventDetail, LoadHandle, ResolvedSession, TraceViewResult } from '@rivus/estela-rpc/trace-store'
import * as z from 'zod/mini'

/** Minimal `TraceStore` surface used by the dsh plugin host (`sessions.ts` and `channel.ts`). */
export interface HostTraceStore {
  cachedKeys(): string[]
  open(traceId: string, owner?: object): Promise<LoadHandle>
  view(traceId: string, owner?: object): Promise<TraceViewResult>
  event(traceId: string, id: string): Promise<EventDetail>
}

export const WORKER_MARKER = '@rivus/dsh-estela/trace-worker'

export const workerBootstrapSchema = z.object({
  marker: z.literal(WORKER_MARKER),
  redacts: z.boolean(),
  home: z.optional(z.string()),
})

export type WorkerBootstrap = z.output<typeof workerBootstrapSchema>

const resolvedSessionSchema = z.object({
  key: z.string(),
  target: z.object({
    path: z.string(),
    sessionId: z.optional(z.string()),
  }),
  expect: z.optional(
    z.object({
      size: z.number(),
      mtimeMs: z.number(),
    }),
  ),
})

export const workerRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('open'),
    reqId: z.int(),
    traceId: z.string(),
    session: resolvedSessionSchema,
  }),
  z.object({
    type: z.literal('release'),
    reqId: z.int(),
  }),
  z.object({
    type: z.literal('view'),
    reqId: z.int(),
    traceId: z.string(),
    session: resolvedSessionSchema,
  }),
  z.object({
    type: z.literal('event'),
    reqId: z.int(),
    traceId: z.string(),
    id: z.string(),
    session: resolvedSessionSchema,
  }),
])

export type WorkerRequest = z.output<typeof workerRequestSchema>

export type WorkerResponse =
  | { readonly type: 'open-done'; readonly reqId: number; readonly cachedKeys: string[] }
  | { readonly type: 'view-ok'; readonly reqId: number; readonly value: TraceViewResult; readonly cachedKeys: string[] }
  | { readonly type: 'event-ok'; readonly reqId: number; readonly value: EventDetail; readonly cachedKeys: string[] }
  | {
      readonly type: 'error'
      readonly reqId: number
      readonly name: string
      readonly message: string
      readonly cachedKeys: string[]
    }

/** Plain cloneable copy of `ResolvedSession` for `postMessage`. */
export function cloneResolvedSession(session: ResolvedSession): ResolvedSession {
  return {
    key: session.key,
    target: {
      path: session.target.path,
      ...(session.target.sessionId === undefined ? {} : { sessionId: session.target.sessionId }),
    },
    ...(session.expect === undefined ? {} : { expect: { size: session.expect.size, mtimeMs: session.expect.mtimeMs } }),
  }
}
