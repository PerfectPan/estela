import type { EventDetail, LoadHandle, ResolvedSession } from '@rivus/estela-rpc/trace-store'
import * as z from 'zod/mini'
import { encodedTraceViewSchema, type TraceViewPayload } from '../contract/view-codec.ts'

/** Minimal `TraceStore` surface used by the dsh plugin host (`sessions.ts` and `channel.ts`). */
export interface HostTraceStore {
  cachedKeys(): string[]
  /** Authoritative cache check when the store runs in a worker whose `cachedKeys()` lags replies. */
  isCached?(key: string): Promise<boolean>
  open(traceId: string, owner?: object): Promise<LoadHandle>
  view(traceId: string, owner?: object): Promise<TraceViewPayload>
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
  z.object({
    type: z.literal('has-cache'),
    reqId: z.int(),
    key: z.string(),
  }),
])

export type WorkerRequest = z.output<typeof workerRequestSchema>

const eventKindSchema = z.enum([
  'user',
  'assistant',
  'reasoning',
  'tool_call',
  'tool_result',
  'request',
  'system',
  'compaction',
  'hook',
  'unknown',
])

const eventDetailEnvelopeSchema = z.looseObject({
  id: z.string(),
  seq: z.number(),
  ts: z.number(),
  kind: eventKindSchema,
  payload: z.looseObject({}),
  source: z.looseObject({
    file: z.string(),
    offset: z.number(),
    length: z.number(),
    line: z.number(),
  }),
  originalUnavailable: z.optional(z.string()),
})

const eventDetailBoundarySchema = z.custom<EventDetail>(value => z.safeParse(eventDetailEnvelopeSchema, value).success)

export const workerResponseSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('open-done'),
    reqId: z.int(),
    cachedKeys: z.array(z.string()),
    view: z.optional(encodedTraceViewSchema),
  }),
  z.object({
    type: z.literal('view-ok'),
    reqId: z.int(),
    value: encodedTraceViewSchema,
    cachedKeys: z.array(z.string()),
  }),
  z.object({
    type: z.literal('event-ok'),
    reqId: z.int(),
    value: eventDetailBoundarySchema,
    cachedKeys: z.array(z.string()),
  }),
  z.object({
    type: z.literal('has-cache-ok'),
    reqId: z.int(),
    cached: z.boolean(),
    cachedKeys: z.array(z.string()),
  }),
  z.object({
    type: z.literal('error'),
    reqId: z.int(),
    name: z.string(),
    message: z.string(),
    cachedKeys: z.array(z.string()),
  }),
])

export type WorkerResponse = z.output<typeof workerResponseSchema>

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
