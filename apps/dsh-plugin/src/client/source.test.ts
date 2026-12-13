import type { EventDetail, TraceViewResult } from '@rivus/estela-core'
import { afterAll, describe, expect, it, vi } from 'vite-plus/test'

// `@rivus/estela-web/embed` defines `EstelaWorkspaceElement extends HTMLElement` and delegates
// Solid click events on `window.document` at import time; supply minimal DOM stubs in Node.
const stubbedDom = vi.hoisted(() => {
  if (typeof globalThis.window === 'undefined') {
    const doc = { addEventListener() {} }
    Object.assign(globalThis, { window: { document: doc }, document: doc, HTMLElement: class {} })
    return true
  }
  return false
})

import { NoLogError, StaleError } from '@rivus/estela-web/embed'
import {
  CHANNEL,
  CHANNEL_ERROR_CODES,
  type ChannelEndpoint,
  type ChannelInput,
  type ChannelResult,
} from '../contract/channel.ts'
import { createEstelaSource, mapChannelFailure } from './source.ts'
import type { ClientRpc, ClientRpcResult } from './types.ts'

afterAll(() => {
  if (stubbedDom) {
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'HTMLElement')
  }
})

describe('mapChannelFailure', () => {
  it('maps estela/no-log to NoLogError and estela/stale to StaleError', () => {
    const noLog = mapChannelFailure({ code: 'estela/no-log', message: 'no file on disk' })
    expect(noLog).toBeInstanceOf(NoLogError)
    expect(noLog.message).toBe('no file on disk')

    const stale = mapChannelFailure({ code: 'estela/stale', message: 'file changed' })
    expect(stale).toBeInstanceOf(StaleError)
    expect(stale.message).toBe('file changed')
  })

  it('maps every other channel refusal code to a plain Error preserving the message', () => {
    const otherCodes = CHANNEL_ERROR_CODES.filter(code => code !== 'estela/no-log' && code !== 'estela/stale')
    expect(otherCodes.length).toBeGreaterThan(0)
    for (const code of otherCodes) {
      const error = mapChannelFailure({ code, message: `refused: ${code}` })
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(NoLogError)
      expect(error).not.toBeInstanceOf(StaleError)
      expect(error.message).toBe(`refused: ${code}`)
    }

    const fallback = mapChannelFailure({ code: 'gateway/bad-request', message: '' })
    expect(fallback).toBeInstanceOf(Error)
    expect(fallback.message).toBe('gateway/bad-request')
  })
})

async function gzipBase64(value: unknown): Promise<string> {
  const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

function minimalView(traceId = 'trace-1'): TraceViewResult {
  return {
    traceId,
    trace: {
      schema: 'estela',
      agent: 'dsh',
      session: { id: 'sess-1' },
      capabilities: [],
      agents: [{ id: 'main' }],
      events: [],
      skipped: [],
    },
    summary: {},
    bytes: 10,
  }
}

describe('createEstelaSource', () => {
  it('opens the session before loading the view on every open() call', async () => {
    const calls: Array<{ channel: string; endpoint: string; payload: unknown }> = []
    let openCount = 0

    const rpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(
        channel: typeof CHANNEL,
        endpoint: E,
        payload: ChannelInput<E>,
      ): Promise<ClientRpcResult<ChannelResult<E>>> {
        calls.push({ channel, endpoint, payload })
        if (endpoint === 'session/open') {
          openCount += 1
          return { ok: true, value: { traceId: `trace-${openCount}` } as ChannelResult<E> }
        }
        if (endpoint === 'trace/view') {
          const { traceId } = payload as ChannelInput<'trace/view'>
          return { ok: true, value: minimalView(traceId) as ChannelResult<E> }
        }
        return { ok: false, error: { code: 'estela/failed', message: 'unexpected endpoint' } }
      },
    }

    const source = createEstelaSource(rpc, 'sess-42')
    const first = await source.open()
    const second = await source.open()

    expect(first.traceId).toBe('trace-1')
    expect(second.traceId).toBe('trace-2')
    expect(calls).toEqual([
      { channel: CHANNEL, endpoint: 'session/open', payload: { sessionId: 'sess-42' } },
      { channel: CHANNEL, endpoint: 'trace/view', payload: { traceId: 'trace-1' } },
      { channel: CHANNEL, endpoint: 'session/open', payload: { sessionId: 'sess-42' } },
      { channel: CHANNEL, endpoint: 'trace/view', payload: { traceId: 'trace-2' } },
    ])
  })

  it('forwards the traceId passed to event() rather than the most recent open() traceId', async () => {
    const calls: Array<{ endpoint: string; payload: unknown }> = []
    const fakeEvent: EventDetail = {
      id: 'ev-9',
      seq: 1,
      ts: 1767225601000,
      kind: 'user',
      payload: { text: 'hello' },
      source: { file: '0', offset: 0, length: 10, line: 1 },
    }
    const fakeView = minimalView('trace-new')

    const rpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(
        _channel: typeof CHANNEL,
        endpoint: E,
        payload: ChannelInput<E>,
      ): Promise<ClientRpcResult<ChannelResult<E>>> {
        calls.push({ endpoint, payload })
        if (endpoint === 'session/open') {
          return { ok: true, value: { traceId: 'trace-new' } as ChannelResult<E> }
        }
        if (endpoint === 'trace/view') {
          return { ok: true, value: fakeView as ChannelResult<E> }
        }
        return { ok: true, value: fakeEvent as ChannelResult<E> }
      },
    }

    const source = createEstelaSource(rpc, 'sess-42')
    await source.open()
    const detail = await source.event('trace-older-from-element', 'ev-9')

    expect(detail).toBe(fakeEvent)
    expect(calls.at(-1)).toEqual({
      endpoint: 'trace/event',
      payload: { traceId: 'trace-older-from-element', id: 'ev-9' },
    })
  })

  it('rejects open() and event() with mapped error classes on channel refusal', async () => {
    const makeRpc = (code: string, message: string): ClientRpc => ({
      async call() {
        return { ok: false, error: { code, message } }
      },
    })

    await expect(createEstelaSource(makeRpc('estela/no-log', 'no log'), 'sess-1').open()).rejects.toBeInstanceOf(
      NoLogError,
    )
    await expect(
      createEstelaSource(makeRpc('estela/stale', 'stale'), 'sess-1').event('t-1', 'e-1'),
    ).rejects.toBeInstanceOf(StaleError)
    await expect(createEstelaSource(makeRpc('estela/unknown-session', 'missing'), 'sess-1').open()).rejects.toThrow(
      'missing',
    )
  })

  it('retries open() with a fresh session/open when trace/view returns estela/stale', async () => {
    const calls: Array<{ endpoint: string; payload: unknown }> = []
    let openCount = 0
    let viewCount = 0
    const fakeView = minimalView('trace-3')

    const rpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(
        _channel: typeof CHANNEL,
        endpoint: E,
        payload: ChannelInput<E>,
      ): Promise<ClientRpcResult<ChannelResult<E>>> {
        calls.push({ endpoint, payload })
        if (endpoint === 'session/open') {
          openCount += 1
          return { ok: true, value: { traceId: `trace-${openCount}` } as ChannelResult<E> }
        }
        if (endpoint === 'trace/view') {
          viewCount += 1
          if (viewCount < 3) {
            return { ok: false, error: { code: 'estela/stale', message: 'log changed before view' } }
          }
          const { traceId } = payload as ChannelInput<'trace/view'>
          return { ok: true, value: { ...fakeView, traceId } as ChannelResult<E> }
        }
        return { ok: false, error: { code: 'estela/failed', message: 'unexpected endpoint' } }
      },
    }

    const result = await createEstelaSource(rpc, 'sess-live').open()

    expect(result.traceId).toBe('trace-3')
    expect(calls).toEqual([
      { endpoint: 'session/open', payload: { sessionId: 'sess-live' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-1' } },
      { endpoint: 'session/open', payload: { sessionId: 'sess-live' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-2' } },
      { endpoint: 'session/open', payload: { sessionId: 'sess-live' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-3' } },
    ])
  })

  it('rejects with StaleError once open() exhausts its stale retry limit', async () => {
    const calls: Array<{ endpoint: string; payload: unknown }> = []
    let openCount = 0

    const rpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(
        _channel: typeof CHANNEL,
        endpoint: E,
        payload: ChannelInput<E>,
      ): Promise<ClientRpcResult<ChannelResult<E>>> {
        calls.push({ endpoint, payload })
        if (endpoint === 'session/open') {
          openCount += 1
          return { ok: true, value: { traceId: `trace-${openCount}` } as ChannelResult<E> }
        }
        return { ok: false, error: { code: 'estela/stale', message: 'keeps changing' } }
      },
    }

    await expect(createEstelaSource(rpc, 'sess-busy').open()).rejects.toBeInstanceOf(StaleError)
    // 1 initial attempt + 3 retries, each re-calling session/open for a fresh traceId.
    expect(calls).toEqual([
      { endpoint: 'session/open', payload: { sessionId: 'sess-busy' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-1' } },
      { endpoint: 'session/open', payload: { sessionId: 'sess-busy' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-2' } },
      { endpoint: 'session/open', payload: { sessionId: 'sess-busy' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-3' } },
      { endpoint: 'session/open', payload: { sessionId: 'sess-busy' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-4' } },
    ])
  })

  it('does not retry non-stale trace/view refusals inside open()', async () => {
    const calls: Array<{ endpoint: string; payload: unknown }> = []

    const rpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(
        _channel: typeof CHANNEL,
        endpoint: E,
        payload: ChannelInput<E>,
      ): Promise<ClientRpcResult<ChannelResult<E>>> {
        calls.push({ endpoint, payload })
        if (endpoint === 'session/open') {
          return { ok: true, value: { traceId: 'trace-1' } as ChannelResult<E> }
        }
        return { ok: false, error: { code: 'estela/failed', message: 'read failed' } }
      },
    }

    await expect(createEstelaSource(rpc, 'sess-err').open()).rejects.toThrow('read failed')
    expect(calls).toEqual([
      { endpoint: 'session/open', payload: { sessionId: 'sess-err' } },
      { endpoint: 'trace/view', payload: { traceId: 'trace-1' } },
    ])
  })

  it('decodes gzip-base64 trace views and events and rejects malformed events at the boundary', async () => {
    const encodedPayload = {
      encoding: 'gzip-base64' as const,
      data: await gzipBase64(minimalView('trace-gz')),
    }
    const sampleEvent: EventDetail = {
      id: 'ev-gz',
      seq: 1,
      ts: 1767225601000,
      kind: 'tool_call',
      payload: { callId: 'c-1', name: 'read', args: { path: 'a.ts' } },
      source: { file: 'session.v4.jsonl', offset: 0, length: 42, line: 2 },
      original: { raw: true },
    }
    const encodedEvent = {
      encoding: 'gzip-base64' as const,
      data: await gzipBase64(sampleEvent),
    }
    const okRpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(
        _channel: typeof CHANNEL,
        endpoint: E,
      ): Promise<ClientRpcResult<ChannelResult<E>>> {
        if (endpoint === 'session/open') {
          return { ok: true, value: { traceId: 'trace-gz' } as ChannelResult<E> }
        }
        if (endpoint === 'trace/event') {
          return { ok: true, value: encodedEvent as ChannelResult<E> }
        }
        return { ok: true, value: encodedPayload as ChannelResult<E> }
      },
    }
    const source = createEstelaSource(okRpc, 'sess-gz')
    const decoded = await source.open()
    expect(decoded.traceId).toBe('trace-gz')
    expect(decoded.trace.agents).toEqual([{ id: 'main' }])
    const decodedEvent = await source.event('trace-gz', 'ev-gz')
    expect(decodedEvent).toEqual(sampleEvent)

    // Both an incomplete trace and a trace with a malformed event entry (events: [null]) must fail validation.
    for (const badView of [
      { traceId: 't', bytes: 1, trace: { events: [] }, summary: {} },
      { ...minimalView('t'), trace: { ...minimalView('t').trace, events: [null] } },
    ]) {
      const partialEncoded = { encoding: 'gzip-base64' as const, data: await gzipBase64(badView) }
      const badRpc: ClientRpc = {
        async call<E extends ChannelEndpoint>(
          _channel: typeof CHANNEL,
          endpoint: E,
        ): Promise<ClientRpcResult<ChannelResult<E>>> {
          if (endpoint === 'session/open') {
            return { ok: true, value: { traceId: 't' } as ChannelResult<E> }
          }
          return { ok: true, value: partialEncoded as ChannelResult<E> }
        },
      }
      await expect(createEstelaSource(badRpc, 'sess-bad').open()).rejects.toThrow('invalid trace view payload')
    }

    // A tool_call event missing required callId/name must fail event validation.
    const badEventRpc: ClientRpc = {
      async call<E extends ChannelEndpoint>(): Promise<ClientRpcResult<ChannelResult<E>>> {
        return {
          ok: true,
          value: {
            encoding: 'gzip-base64',
            data: await gzipBase64({
              id: 'e-bad',
              seq: 1,
              ts: 1,
              kind: 'tool_call',
              payload: {},
              source: { file: '0', offset: 0, length: 1, line: 1 },
            }),
          } as ChannelResult<E>,
        }
      },
    }
    await expect(createEstelaSource(badEventRpc, 'sess-bad-ev').event('t', 'e-bad')).rejects.toThrow(
      'invalid trace event payload',
    )

    // Missing DecompressionStream fails with an explicit capability error instead of a raw ReferenceError.
    vi.stubGlobal('DecompressionStream', undefined)
    try {
      await expect(createEstelaSource(okRpc, 'sess-old-browser').open()).rejects.toThrow('DecompressionStream')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('calls trace/report, triggers a Blob download with the returned filename, and revokes the object URL', async () => {
    vi.useFakeTimers()
    const calls: Array<{ channel: string; endpoint: string; payload: unknown }> = []
    const clicked: Array<{ href: string; download: string }> = []
    const appended: unknown[] = []
    let removed = false
    const fakeAnchor = {
      href: '',
      download: '',
      style: { display: '' },
      click() {
        clicked.push({ href: this.href, download: this.download })
      },
      remove() {
        removed = true
      },
    }
    const prevDoc = globalThis.document
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:estela-report-test')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    Object.assign(globalThis, {
      document: {
        addEventListener() {},
        createElement: (tag: string) => {
          expect(tag).toBe('a')
          return fakeAnchor
        },
        body: {
          append(node: unknown) {
            appended.push(node)
          },
        },
      },
    })

    try {
      const rpc: ClientRpc = {
        async call<E extends ChannelEndpoint>(
          channel: typeof CHANNEL,
          endpoint: E,
          payload: ChannelInput<E>,
        ): Promise<ClientRpcResult<ChannelResult<E>>> {
          calls.push({ channel, endpoint, payload })
          return {
            ok: true,
            value: {
              filename: 'estela-report-sess-42.html',
              html: '<!doctype html><html><body>report</body></html>',
              truncated: true,
              events: 2000,
              total: 2500,
            } as ChannelResult<E>,
          }
        },
      }

      const source = createEstelaSource(rpc, 'sess-42')
      const summary = await source.exportReport!('trace-9', 'zh-CN')

      expect(summary).toEqual({
        filename: 'estela-report-sess-42.html',
        truncated: true,
        events: 2000,
        total: 2500,
      })
      expect(calls).toEqual([
        { channel: CHANNEL, endpoint: 'trace/report', payload: { traceId: 'trace-9', locale: 'zh-CN' } },
      ])
      expect(createObjectURL).toHaveBeenCalledTimes(1)
      const blob = createObjectURL.mock.calls[0]?.[0]
      expect(blob).toBeInstanceOf(Blob)
      if (blob instanceof Blob) {
        expect(blob.type).toBe('text/html;charset=utf-8')
        expect(await blob.text()).toBe('<!doctype html><html><body>report</body></html>')
      }
      expect(appended).toEqual([fakeAnchor])
      expect(clicked).toEqual([{ href: 'blob:estela-report-test', download: 'estela-report-sess-42.html' }])
      expect(removed).toBe(true)
      expect(revokeObjectURL).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1_000)
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:estela-report-test')
    } finally {
      Object.assign(globalThis, { document: prevDoc })
      createObjectURL.mockRestore()
      revokeObjectURL.mockRestore()
      vi.useRealTimers()
    }
  })

  it('rejects exportReport on channel refusals and malformed payloads without creating a blob URL', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    try {
      const staleRpc: ClientRpc = {
        async call() {
          return { ok: false, error: { code: 'estela/stale', message: 'snapshot changed' } }
        },
      }
      await expect(createEstelaSource(staleRpc, 'sess-1').exportReport!('t-1', 'en')).rejects.toBeInstanceOf(StaleError)

      const malformedRpc: ClientRpc = {
        async call<E extends ChannelEndpoint>(): Promise<ClientRpcResult<ChannelResult<E>>> {
          return { ok: true, value: { filename: '', html: '' } as unknown as ChannelResult<E> }
        },
      }
      await expect(createEstelaSource(malformedRpc, 'sess-1').exportReport!('t-1', 'en')).rejects.toThrow(
        'invalid report export payload',
      )
      expect(createObjectURL).not.toHaveBeenCalled()
    } finally {
      createObjectURL.mockRestore()
    }
  })
})
