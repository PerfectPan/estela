// @vitest-environment happy-dom
import type { LoadClient } from '@/workspace/model/load-session.ts'
import type { TraceViewResult } from '@rivus/estela-core'
import { createRoot, createSignal } from 'solid-js'
import { expect, it } from 'vite-plus/test'
import { createComparisonLoads } from './loads.ts'

function view(traceId: string): TraceViewResult {
  return {
    traceId,
    summary: {},
    bytes: 80,
    trace: {
      schema: 'estela',
      agent: 'test',
      session: { id: traceId },
      agents: [],
      events: [],
      skipped: [],
      capabilities: [],
    },
  }
}

function setup() {
  const [ids, change] = createSignal<[string, string]>(['a', 'b'])
  const opened: string[] = []
  const cancelled: string[] = []
  const waiting = new Map<string, PromiseWithResolvers<TraceViewResult>>()
  const client: LoadClient = {
    status: 'connected',
    onStatus: () => () => {},
    loadTrace: async id => {
      opened.push(id)
      return { loadId: id, cached: false, totalBytes: 80 }
    },
    subscribe: (channel, id) => ({
      cancel: () => cancelled.push(id),
      async *[Symbol.asyncIterator]() {
        if (channel === 'load-progress') {
          yield { bytesRead: 40, totalBytes: 80 }
        }
      },
    }),
    traceView: id => {
      const gate = Promise.withResolvers<TraceViewResult>()
      waiting.set(id, gate)
      return gate.promise
    },
    event: async () => {
      throw new Error('unexpected get-event')
    },
  }
  const loads = createRoot(dispose => ({ ...createComparisonLoads(ids, async () => client), dispose }))
  return { ...loads, change, opened, cancelled, waiting }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

it('serializes loads and retries through a single owner even when A fails before B is ready', async () => {
  const pair = setup()
  await tick()
  expect(pair.opened).toEqual(['a'])
  expect(pair.a().state()).toEqual({ status: 'loading', bytesRead: 40, totalBytes: 80 })
  expect(pair.b().state()).toBeUndefined()
  pair.waiting.get('a')!.reject(new Error('unknown trace id: a'))
  await tick()
  expect(pair.a().state()?.status).toBe('error')
  expect(pair.opened).toEqual(['a', 'b'])
  pair.a().retry()
  await tick()
  expect(pair.opened).toEqual(['a', 'b'])
  pair.waiting.get('b')!.resolve(view('b'))
  await tick()
  expect(pair.b().session()?.traceId).toBe('b')
  expect(pair.opened).toEqual(['a', 'b', 'a'])
  pair.waiting.get('a')!.resolve(view('a'))
  await tick()
  expect(pair.a().session()?.traceId).toBe('a')
  pair.dispose()
})

it('retains loads by id, cancels a replaced stream and ignores its late response and queued work on exit', async () => {
  const pair = setup()
  await tick()
  pair.change(['b', 'a'])
  await tick()
  expect(pair.opened).toEqual(['a'])
  pair.waiting.get('a')!.resolve(view('a'))
  await tick()
  expect(pair.b().session()?.traceId).toBe('a')
  expect(pair.opened).toEqual(['a', 'b'])
  pair.change(['a', 'c'])
  await tick()
  expect(pair.cancelled).toEqual(['b'])
  expect(pair.opened).toEqual(['a', 'b', 'c'])
  pair.waiting.get('b')!.resolve(view('b'))
  await tick()
  expect(pair.a().session()?.traceId).toBe('a')
  expect(pair.b().state()?.status).toBe('loading')
  pair.change(['d', 'c'])
  pair.dispose()
  pair.waiting.get('c')!.resolve(view('c'))
  await tick()
  expect(pair.opened).toEqual(['a', 'b', 'c'])
  expect(pair.cancelled).toEqual(['b', 'a', 'c'])
})
