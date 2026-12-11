// @vitest-environment happy-dom
import { For } from 'solid-js'
import { describe, expect, it } from 'vite-plus/test'
import { priceTrace, snapshotPricing } from '@rivus/estela-kernel'
import { en } from '@/i18n/dictionary.en.ts'
import { buildLedgerModel } from '@/workspace/model/ledger-model.ts'
import { sample } from '../../../test/support/ledger-trace.ts'
import { useMount } from '../../../test/support/mount.ts'
import type { RowContext } from './row-frame.tsx'
import { TurnHeader } from './turn-header.tsx'

const { mount } = useMount()

/** The sample with `r1` outputting 85 tokens over 2000 ms; the subagent's `s1` and `r2` record nothing. */
function ratedSample(): ReturnType<typeof sample> {
  const trace = sample()
  const r1 = trace.events.find(event => event.id === 'r1')!
  if (r1.kind !== 'request') {
    throw new Error('r1 is a request')
  }
  r1.payload = { ...r1.payload, usage: { inputTokens: 100, outputTokens: 85 }, durationMs: 2000 }
  return trace
}

function headers(trace: ReturnType<typeof sample>): HTMLElement[] {
  const model = buildLedgerModel(trace)
  const ctx: RowContext = {
    model,
    cost: priceTrace(trace, snapshotPricing()),
    turnCosts: new Map(),
    start: 0,
    dim: false,
  }
  const host = mount(() => (
    <For each={model.turns}>
      {(group, index) => (
        <TurnHeader group={group} number={index() + 1} collapsed={false} ctx={ctx} onToggle={() => {}} />
      )}
    </For>
  ))
  return [...host.querySelectorAll<HTMLElement>('[data-testid="turn-totals"]')]
}

describe('TurnHeader', () => {
  it('appends the turn rate after its duration, with the basis on hover, only for a turn with a paired request', () => {
    const totals = headers(ratedSample())
    expect(totals.map(span => span.textContent)).toEqual(['2 requests · 2s · 42.5 tok/s', '1 request'])
    expect(totals[0]!.getAttribute('title')).toBe(en.speed.basis)
    expect(totals[1]!.getAttribute('title')).toBeNull()
  })

  it('shows no rate for a turn whose requests record no duration', () => {
    const totals = headers(sample())
    expect(totals.map(span => span.textContent)).toEqual(['2 requests', '1 request'])
    expect(totals.every(span => span.getAttribute('title') === null)).toBe(true)
  })
})
