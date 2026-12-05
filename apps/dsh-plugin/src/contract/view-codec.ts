import type { EventDetail, TraceViewResult } from '@rivus/estela-rpc/trace-store'
import { isTrace, traceEventSchema } from '@rivus/estela-schema'
import * as z from 'zod/mini'

/**
 * Gzip-compressed JSON payload produced inside the host worker thread so large multi-event views
 * cross the worker boundary and dsh's JSON RPC transport as one ASCII string without rebuilding or
 * re-stringifying the event object graph on dsh's event loop.
 */
interface EncodedTraceView {
  readonly encoding: 'gzip-base64'
  readonly data: string
}

/**
 * Gzip-compressed JSON payload for a full event detail, exposing `originalUnavailable` on the
 * outer envelope so the host channel can run stale-file checks without decoding the event.
 */
interface EncodedEventDetail {
  readonly encoding: 'gzip-base64'
  readonly data: string
  readonly originalUnavailable?: string
}

export type TraceViewPayload = TraceViewResult | EncodedTraceView
export type EventDetailPayload = EventDetail | EncodedEventDetail

export const encodedTraceViewSchema = z.object({
  encoding: z.literal('gzip-base64'),
  data: z.string().check(z.minLength(1)),
})

export const encodedEventDetailSchema = z.object({
  encoding: z.literal('gzip-base64'),
  data: z.string().check(z.minLength(1)),
  originalUnavailable: z.optional(z.string()),
})

const traceViewEnvelopeSchema = z.object({
  traceId: z.string(),
  bytes: z.number(),
  summary: z.looseObject({}),
  trace: z.unknown(),
})

const eventUnavailableSchema = z.looseObject({
  originalUnavailable: z.optional(z.string()),
})

/** Canonical `TraceViewResult` guard backed by `@rivus/estela-schema`'s `isTrace`. */
export function isTraceViewResult(value: unknown): value is TraceViewResult {
  const parsed = z.safeParse(traceViewEnvelopeSchema, value)
  return parsed.success && isTrace(parsed.data.trace)
}

/** Canonical `EventDetail` guard backed by `@rivus/estela-schema`'s per-kind `traceEventSchema`. */
export function isEventDetail(value: unknown): value is EventDetail {
  return z.safeParse(traceEventSchema, value).success && z.safeParse(eventUnavailableSchema, value).success
}

export const traceViewBoundarySchema = z.custom<TraceViewResult>(isTraceViewResult)
export const eventDetailBoundarySchema = z.custom<EventDetail>(isEventDetail)

function decodeBase64(encoded: string): Uint8Array<ArrayBuffer> {
  const binary = atob(encoded)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

async function gunzipToText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('this browser does not support DecompressionStream to decode Estela views')
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

/**
 * Decodes a `trace/view` channel payload (either a worker-encoded `gzip-base64` blob or an
 * in-process `TraceViewResult`) and validates every event against the canonical trace schema.
 */
export async function decodeTraceView(payload: unknown): Promise<TraceViewResult> {
  const encoded = z.safeParse(encodedTraceViewSchema, payload)
  const raw: unknown = encoded.success ? JSON.parse(await gunzipToText(decodeBase64(encoded.data.data))) : payload
  if (!isTraceViewResult(raw)) {
    throw new Error('invalid trace view payload')
  }
  return raw
}

/**
 * Decodes a `trace/event` channel payload (either a worker-encoded `gzip-base64` blob or a plain
 * `EventDetail`) and validates it against the canonical per-kind event schema.
 */
export async function decodeEventDetail(payload: unknown): Promise<EventDetail> {
  const encoded = z.safeParse(encodedEventDetailSchema, payload)
  const raw: unknown = encoded.success ? JSON.parse(await gunzipToText(decodeBase64(encoded.data.data))) : payload
  if (!isEventDetail(raw)) {
    throw new Error('invalid trace event payload')
  }
  return raw
}
