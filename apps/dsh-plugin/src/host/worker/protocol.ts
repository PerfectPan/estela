import type { LoadHandle, ReportLocale, ResolvedSession, WatchedTarget } from '@rivus/estela-core'
import * as z from 'zod/mini'
import { reportExportPayloadSchema, type ReportExportPayload } from '../../contract/channel.ts'
import {
  encodedEventDetailSchema,
  encodedTraceViewSchema,
  eventDetailBoundarySchema,
  traceViewAppendBoundarySchema,
  traceViewBoundarySchema,
  type EventDetailPayload,
  type TraceViewPayload,
} from '../../contract/view-codec.ts'

/** Minimal `TraceStore` surface used by the dsh plugin host (`sessions.ts` and `channel.ts`). */
export interface HostTraceStore {
  cachedKeys(): string[]
  /** Authoritative cache check when the store runs in a worker whose `cachedKeys()` lags replies. */
  isCached?(key: string): Promise<boolean>
  open(traceId: string, owner?: object): Promise<LoadHandle>
  /** Like `open`, but prefetches a `viewSince(traceId, sinceTraceId)` delta inside the worker. */
  openSince?(traceId: string, sinceTraceId: string): Promise<LoadHandle>
  view(traceId: string, owner?: object): Promise<TraceViewPayload>
  /** Incremental view refresh returning a compact `TraceViewAppend` when `sinceTraceId` is still cached. */
  viewSince?(traceId: string, sinceTraceId: string, owner?: object): Promise<TraceViewPayload>
  /** Source file paths observed for `traceId` (main log + subagents) when cached in a worker. */
  watchedFiles?(traceId: string): readonly string[] | undefined
  /** Unavailable subagent lane ids observed for `traceId` when cached in a worker. */
  unavailableLanes?(traceId: string): readonly string[] | undefined
  /** Async watched-target lookup on in-process `TraceStore`. */
  watchedTarget?(traceId: string): Promise<WatchedTarget>
  event(traceId: string, id: string): Promise<EventDetailPayload>
  /** Builds a self-contained redacted HTML report inside the worker thread. */
  report?(traceId: string, locale: ReportLocale | undefined, templateHtml: string): Promise<ReportExportPayload>
}

export const WORKER_MARKER = '@rivus/dsh-estela/trace-worker'

export const workerBootstrapSchema = z.object({
  marker: z.literal(WORKER_MARKER),
  redacts: z.boolean(),
  home: z.optional(z.string()),
})

export type WorkerBootstrap = z.output<typeof workerBootstrapSchema>

const fileStampSchema = z.object({
  size: z.number(),
  mtimeMs: z.number(),
})

const expectedFileStampSchema = z.object({
  path: z.string(),
  stamp: z.nullable(fileStampSchema),
})

const resolvedSessionSchema = z.object({
  key: z.string(),
  target: z.object({
    path: z.string(),
    sessionId: z.optional(z.string()),
  }),
  expect: z.optional(fileStampSchema),
  expectFiles: z.optional(z.array(expectedFileStampSchema)),
})

const traceSessionRequestFields = {
  reqId: z.int(),
  traceId: z.string(),
  session: resolvedSessionSchema,
  sinceTraceId: z.optional(z.string()),
}

export const workerRequestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open'), ...traceSessionRequestFields }),
  z.object({ type: z.literal('release'), reqId: z.int() }),
  z.object({ type: z.literal('view'), ...traceSessionRequestFields }),
  z.object({
    type: z.literal('event'),
    reqId: z.int(),
    traceId: z.string(),
    id: z.string(),
    session: resolvedSessionSchema,
  }),
  z.object({
    type: z.literal('report'),
    reqId: z.int(),
    traceId: z.string(),
    locale: z.optional(z.enum(['en', 'zh-CN'])),
    templateHtml: z.string(),
    session: resolvedSessionSchema,
  }),
  z.object({ type: z.literal('has-cache'), reqId: z.int(), key: z.string() }),
])

export type WorkerRequest = z.output<typeof workerRequestSchema>

const traceViewPayloadSchema = z.union([encodedTraceViewSchema, traceViewBoundarySchema, traceViewAppendBoundarySchema])
const eventDetailPayloadSchema = z.union([encodedEventDetailSchema, eventDetailBoundarySchema])

export const workerResponseSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('open-done'),
    reqId: z.int(),
    cachedKeys: z.array(z.string()),
    view: z.optional(traceViewPayloadSchema),
    watchedFiles: z.optional(z.array(z.string())),
    unavailableLanes: z.optional(z.array(z.string())),
  }),
  z.object({
    type: z.literal('view-ok'),
    reqId: z.int(),
    value: traceViewPayloadSchema,
    cachedKeys: z.array(z.string()),
    watchedFiles: z.optional(z.array(z.string())),
    unavailableLanes: z.optional(z.array(z.string())),
  }),
  z.object({
    type: z.literal('event-ok'),
    reqId: z.int(),
    value: eventDetailPayloadSchema,
    cachedKeys: z.array(z.string()),
  }),
  z.object({
    type: z.literal('report-ok'),
    reqId: z.int(),
    value: reportExportPayloadSchema,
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
export type ClonedResolvedSession = z.output<typeof resolvedSessionSchema>

export function cloneResolvedSession(session: ResolvedSession): ClonedResolvedSession {
  return {
    key: session.key,
    target: {
      path: session.target.path,
      ...(session.target.sessionId === undefined ? {} : { sessionId: session.target.sessionId }),
    },
    ...(session.expect === undefined ? {} : { expect: { size: session.expect.size, mtimeMs: session.expect.mtimeMs } }),
    ...(session.expectFiles === undefined
      ? {}
      : {
          expectFiles: session.expectFiles.map(extra => ({
            path: extra.path,
            stamp: extra.stamp === null ? null : { size: extra.stamp.size, mtimeMs: extra.stamp.mtimeMs },
          })),
        }),
  }
}
