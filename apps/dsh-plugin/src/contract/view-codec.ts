import type { TraceViewResult } from '@rivus/estela-rpc/trace-store'
import * as z from 'zod/mini'

/**
 * Gzip-compressed JSON payload produced inside the host worker thread so large multi-event views
 * cross the worker boundary and dsh's JSON RPC transport as one ASCII string without rebuilding or
 * re-stringifying the event object graph on dsh's event loop.
 */
export interface EncodedTraceView {
  readonly encoding: 'gzip-base64'
  readonly data: string
}

export type TraceViewPayload = TraceViewResult | EncodedTraceView

export const encodedTraceViewSchema = z.object({
  encoding: z.literal('gzip-base64'),
  data: z.string().check(z.minLength(1)),
})

const traceViewEnvelopeSchema = z.looseObject({
  traceId: z.string(),
  bytes: z.number(),
  summary: z.looseObject({}),
  trace: z.looseObject({
    schema: z.literal('estela'),
    agent: z.string(),
    session: z.looseObject({ id: z.string() }),
    capabilities: z.array(z.string()),
    agents: z.array(z.looseObject({ id: z.string() })),
    events: z.custom<unknown[]>(value => Array.isArray(value)),
    skipped: z.custom<unknown[]>(value => Array.isArray(value)),
  }),
})

/**
 * O(1) structural guard for `TraceViewResult` at the worker and browser boundaries: validates all
 * required top-level `TraceViewResult` and `Trace` fields without walking `events[]`.
 */
export const traceViewBoundarySchema = z.custom<TraceViewResult>(
  value => z.safeParse(traceViewEnvelopeSchema, value).success,
)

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
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

/**
 * Decodes a `trace/view` channel payload (either a worker-encoded `gzip-base64` blob or an
 * in-process `TraceViewResult`) and validates its top-level `Trace` structure at the boundary.
 */
export async function decodeTraceView(payload: unknown): Promise<TraceViewResult> {
  const encoded = z.safeParse(encodedTraceViewSchema, payload)
  const raw: unknown = encoded.success ? JSON.parse(await gunzipToText(decodeBase64(encoded.data.data))) : payload
  const parsed = z.safeParse(traceViewBoundarySchema, raw)
  if (!parsed.success) {
    throw new Error('invalid trace view payload')
  }
  return parsed.data
}
