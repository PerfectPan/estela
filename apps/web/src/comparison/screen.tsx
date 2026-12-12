import { compareSessions, snapshotPricing } from '@rivus/estela-kernel'
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from 'solid-js'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { connectionLost } from '@/shell/connection.ts'
import { ConnectionLost } from '@/shell/connection-lost.tsx'
import { connectSession } from '@/shell/load-client.ts'
import { comparisonHash } from '@/shell/router.ts'
import { TopBar } from '@/shell/top-bar.tsx'
import { createComparisonLoads } from './loads.ts'
import { SessionPicker } from './session-picker.tsx'
import { SessionSide } from './session-side.tsx'
import { Metrics } from './metrics.tsx'
import { ContextChart } from './context-chart.tsx'
import { Tools } from './tools.tsx'

export function Comparison(props: { ids: [string, string] }) {
  const sides = createComparisonLoads(
    () => props.ids,
    () => connectSession('snapshot'),
  )
  const [choosing, choose] = createSignal<'A' | 'B'>()
  const comparison = createMemo(() => {
    const a = sides.a().session()
    const b = sides.b().session()
    return a && b ? compareSessions(a.trace, b.trace, snapshotPricing()) : undefined
  })

  function search() {
    if (!connectionLost()) {
      choose('B')
    }
  }
  const onKey = (event: KeyboardEvent) => {
    if (!choosing() && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault()
      search()
    }
  }
  window.addEventListener('keydown', onKey)
  onCleanup(() => window.removeEventListener('keydown', onKey))
  createEffect(
    on(
      () => props.ids,
      () => choose(undefined),
    ),
  )

  return (
    <div class="comparison flex h-full min-h-0 flex-col bg-background text-foreground">
      <TopBar
        crumbs={[c('title')]}
        searchIcon
        jumpLabel="browser.searchSessions"
        onJump={search}
        actions={
          <a class="compare-action" href={comparisonHash(props.ids[1], props.ids[0])}>
            {c('swap')}
          </a>
        }
      />
      <Show when={connectionLost()}>
        <ConnectionLost compact />
      </Show>
      <main class="min-h-0 flex-1 overflow-y-auto">
        <div class="comparison-body">
          <h1 class="sr-only">{c('title')}</h1>
          <div class="comparison-grid sessions">
            <SessionSide side="A" load={sides.a()} info={comparison()?.a} onChange={() => choose('A')} />
            <SessionSide side="B" load={sides.b()} info={comparison()?.b} onChange={() => choose('B')} />
          </div>
          <Show when={comparison()}>
            {data => (
              <>
                <div class="comparison-grid">
                  <Metrics data={data()} section="totals" />
                  <div class="min-w-0">
                    <ContextChart a={data().a.context} b={data().b.context} />
                    <Metrics data={data()} section="peaks" />
                  </div>
                </div>
                <Tools data={data()} />
              </>
            )}
          </Show>
        </div>
      </main>
      <Show when={choosing()}>
        {side => <SessionPicker side={side()} ids={props.ids} onClose={() => choose(undefined)} />}
      </Show>
    </div>
  )
}
