import { createMemo, For, Show } from 'solid-js'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { locale, translate as t } from '@/i18n/locale.ts'
import { formatNumber, formatOptional } from '@/lib/format.ts'
import { chartData, type ContextSeries } from './chart.ts'

const WIDTH = 360
const HEIGHT = 48

export function ContextChart(props: { a: ContextSeries; b: ContextSeries }) {
  const chart = createMemo(() => chartData(props.a, props.b))
  const slot = () => WIDTH / chart().slots
  const width = () => Math.min(18, slot() * 0.75)
  const number = (value: number) => formatNumber(value, locale())
  const tokens = (value: number | undefined) => formatOptional(value, number, t('common.dash'))
  return (
    <section class="context-chart">
      <div class="compare-heading">
        <h2>{c('context')}</h2>
        <span>{c('endpoints')}</span>
      </div>
      <For each={chart().rows}>
        {(row, index) => (
          <div class="context-series">
            <strong>{index() === 0 ? 'A' : 'B'}</strong>
            <Show when={row.bars.length} fallback={<span>{t('bottlenecks.noRequests')}</span>}>
              <svg
                viewBox={`-1 -1 ${WIDTH + 2} ${HEIGHT + 3}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={c('context')}
              >
                <path d={`M0 ${HEIGHT}h${slot() * row.bars.length}`} stroke="var(--input)" />
                <For each={row.bars}>
                  {(bar, position) => {
                    const height =
                      bar.value === undefined ? 0 : Math.max(1, (bar.value / Math.max(chart().peak, 1)) * HEIGHT)
                    const name = () =>
                      bar.from === bar.to
                        ? c('amount', { index: number(bar.from) })
                        : c('range', { from: number(bar.from), to: number(bar.to) })
                    return (
                      <rect
                        x={(position() + 0.5) * slot() - width() / 2}
                        y={height ? HEIGHT - height : 0}
                        width={width()}
                        height={height || HEIGHT}
                        rx="1"
                        fill={height ? 'var(--kind-request)' : 'transparent'}
                        stroke={height ? 'none' : 'var(--input)'}
                      >
                        <title>
                          {name()} · {tokens(bar.value)}
                        </title>
                      </rect>
                    )
                  }}
                </For>
                <For each={row.markers}>
                  {position => (
                    <path
                      d={`M${position * slot()} 0v${HEIGHT}`}
                      stroke="var(--muted-foreground)"
                      stroke-dasharray="3 3"
                    />
                  )}
                </For>
              </svg>
            </Show>
            <span class="font-mono text-right">
              {tokens(row.first)} → {tokens(row.last)}
            </span>
          </div>
        )}
      </For>
      <p class="compare-note">
        {c('scale')} <Show when={chart().step > 1}>{c('grouped', { count: number(chart().step) })}</Show>
      </p>
    </section>
  )
}
