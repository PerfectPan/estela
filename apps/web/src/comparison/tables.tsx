import type { ComparedReading, SessionComparison } from '@rivus/estela-kernel'
import { createMemo, createSignal, For } from 'solid-js'
import { byteCount, dash, failureRate, interval, num, numOpt, points, tps, usd } from '@/i18n/locale-format.ts'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { translate as t } from '@/i18n/locale.ts'
import { costBasisText, priceVersionText } from '@/lib/cost-text.ts'
import { escapeBidi } from '@/lib/event-text.ts'
import { Btn } from '@/components/common.tsx'
import { ACTION_BUTTON } from './session-picker.tsx'

type ContextSeries = SessionComparison['a']['context']
type FieldKey = keyof SessionComparison['totals'] | Exclude<keyof SessionComparison['tools'][number], 'name'>

const METRIC_COLS = ['a', 'b', 'delta'] as const
const TOOL_COLS = ['calls', 'paired', 'failures', 'failureRate', 'elapsed', 'bytes'] as const
const TOTALS = [
  'usd',
  'cache',
  'input',
  'output',
  'duration',
  'speed',
  'turns',
  'requests',
  'compactions',
  'subagents',
  'failedTools',
] as const
const PEAKS = ['input', 'output', 'duration', 'usd'] as const
const [TOOL_PAGE, MAX_BARS, CHART_W, CHART_H] = [20, 120, 360, 48]

const S = {
  head: 'mb-[9px] flex flex-wrap items-center justify-between gap-2.5',
  title: 'text-[16px] font-semibold leading-[1.35] tracking-[-0.01em]',
  note: 'mt-2 text-[12px] leading-normal text-muted-foreground',
  small: 'block font-sans text-[11.5px] leading-[1.4] text-muted-foreground max-[680px]:whitespace-normal',
  th: 'border-b border-border p-2 font-normal align-top max-[680px]:px-1',
  tth: 'border-b border-border px-2.5 py-[5px] font-normal align-top',
  td: 'w-[22%] whitespace-nowrap border-b border-border p-2 align-top font-mono text-[12px] leading-[1.4] data-[column=delta]:bg-selection data-[missing=true]:text-muted-foreground max-[680px]:px-1',
  tdC: 'whitespace-nowrap border-b border-border px-2.5 py-[5px] align-top font-mono text-[12px] leading-[1.4] data-[missing=true]:text-muted-foreground',
  series:
    'context-series grid grid-cols-[16px_minmax(0,1fr)_132px] items-center gap-3 py-1.5 text-[12px] break-words max-[680px]:grid-cols-[12px_minmax(0,1fr)_100px] max-[680px]:gap-[7px]',
  toolName:
    'w-[20%] break-words border-b border-border px-2.5 py-[5px] text-left align-top font-mono text-[12.5px] font-medium leading-[1.45]',
} as const

const head = (title: string, note: string, basis?: string) => (
  <div class={S.head}>
    <h2 class={S.title}>{title}</h2>
    <span class="text-[12px] text-muted-foreground" title={basis}>
      {note}
    </span>
  </div>
)

/** @internal */
export function chartData(a: ContextSeries, b: ContextSeries) {
  const length = Math.max(a.input.length, b.input.length)
  const step = Math.max(1, Math.ceil(length / MAX_BARS))
  let peak = 0
  const series = ({ input, compactions }: ContextSeries) => {
    const bars: { from: number; to: number; value: number | undefined }[] = []
    for (let i = 0; i < input.length; i += step) {
      const end = Math.min(input.length, i + step)
      let value: number | undefined
      for (let at = i; at < end; at++) {
        const s = input[at]
        if (s !== undefined && (value === undefined || s > value)) {
          value = s
          peak = Math.max(peak, value)
        }
      }
      bars.push({ from: i + 1, to: end, value })
    }
    return {
      bars,
      markers: [...new Set(compactions.map(pos => Math.round(pos / step)))],
      first: input[0],
      last: input.at(-1),
    }
  }
  return { rows: [series(a), series(b)], step, peak, slots: Math.max(1, Math.ceil(length / step)) }
}

const amount = (key: FieldKey, v: number, delta: boolean): string =>
  key === 'bytes'
    ? byteCount(v)
    : key === 'usd'
      ? usd(v)
      : key === 'cache' || key === 'failureRate'
        ? delta
          ? c('points', { value: points(v) })
          : failureRate(v)
        : key === 'duration' || key === 'elapsed'
          ? interval(v)
          : key === 'speed'
            ? tps(v)
            : num(v)

const metricLabel = (f: keyof SessionComparison['totals']) =>
  f === 'input' || f === 'output' || f === 'duration' || f === 'usd'
    ? t(`bottlenecks.${f}`)
    : f === 'turns'
      ? t('browser.turns')
      : f === 'compactions'
        ? t('timeline.compactionsLabel')
        : f === 'failedTools'
          ? c('failed')
          : c(f)

function valueCell(
  field: FieldKey,
  metric: ComparedReading,
  column: 'a' | 'b' | 'delta',
  basis?: () => string | undefined,
  compact?: boolean,
) {
  const item = column === 'delta' ? undefined : metric[column]
  const val = column === 'delta' ? metric.delta : item && item.status !== 'unavailable' ? item.value : undefined
  const text = () =>
    val === undefined
      ? dash()
      : (column === 'delta' && val !== 0 ? (val > 0 ? '+' : '−') : '')
        + amount(field, Math.abs(val), column === 'delta')
        + (item?.status === 'partial' && item.shortened ? '*' : '')
  const note = () => {
    const partial = item && item.status !== 'complete' ? item.partial : undefined
    if (!partial) {
      return
    }
    return field === 'usd'
      ? c('unpriced', { count: num(partial.total - partial.recorded), total: num(partial.total) })
      : val !== undefined
        ? c('coverage', { count: num(partial.recorded), total: num(partial.total) })
        : undefined
  }
  return (
    <td data-missing={val === undefined} data-column={column} class={compact ? S.tdC : S.td}>
      {text()}
      {val !== undefined && basis?.() && <small class={S.small}> {basis()}</small>}
      {note() && <small class={S.small}> {note()}</small>}
    </td>
  )
}

export function Metrics(props: { data: SessionComparison; section: 'totals' | 'peaks' }) {
  const summary = props.section === 'totals'
  const title = () => c(summary ? 'summary' : 'peaks')
  const rows = () =>
    summary
      ? TOTALS.map(key => ({ key, metric: props.data.totals[key] }))
      : PEAKS.map(key => ({ key, metric: props.data.peaks[key] }))
  return (
    <section class="min-w-0">
      {head(title(), priceVersionText(props.data.version), costBasisText(props.data.version))}
      <div class="overflow-x-auto">
        <table class="w-full min-w-[400px] text-right tabular-nums max-[680px]:min-w-0" aria-label={title()}>
          <thead class="bg-secondary text-[12px] text-muted-foreground">
            <tr>
              <th scope="col" class={`${S.th} text-left`}>
                {c('metric')}
              </th>
              <th scope="col" class={S.th}>
                A
              </th>
              <th scope="col" class={S.th}>
                B
              </th>
              <th scope="col" data-column="delta" class={`${S.th} bg-selection`}>
                {c('delta')}
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {row => (
                <tr class="hover:bg-accent">
                  <th scope="row" class={`${S.th} text-left max-[680px]:text-[12px]`}>
                    {metricLabel(row.key)}
                  </th>
                  <For each={METRIC_COLS}>
                    {col =>
                      valueCell(
                        row.key,
                        row.metric,
                        col,
                        summary && row.key === 'duration' && col !== 'delta'
                          ? () => c(props.data[col].durationBasis ?? 'mixed')
                          : undefined,
                      )
                    }
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <p class={S.note}>{summary ? c('basis') : t('bottlenecks.missing')}</p>
    </section>
  )
}

export function ContextChart(props: { a: ContextSeries; b: ContextSeries }) {
  const chart = createMemo(() => chartData(props.a, props.b))
  const slot = () => CHART_W / chart().slots
  const width = () => Math.min(18, slot() * 0.75)
  return (
    <section class="mb-[22px]">
      {head(c('context'), c('endpoints'))}
      <For each={chart().rows}>
        {(row, i) => (
          <div class={S.series}>
            <strong>{i() === 0 ? 'A' : 'B'}</strong>
            {row.bars.length ? (
              <svg
                class="h-[52px] w-full"
                viewBox={`-1 -1 ${CHART_W + 2} ${CHART_H + 3}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={c('context')}
              >
                <path d={`M0 ${CHART_H}h${slot() * row.bars.length}`} stroke="var(--input)" />
                <For each={row.bars}>
                  {(bar, pos) => {
                    const h =
                      bar.value === undefined ? 0 : Math.max(1, (bar.value / Math.max(chart().peak, 1)) * CHART_H)
                    const lbl = () =>
                      bar.from === bar.to
                        ? c('amount', { index: num(bar.from) })
                        : c('range', { from: num(bar.from), to: num(bar.to) })
                    return (
                      <rect
                        x={(pos() + 0.5) * slot() - width() / 2}
                        y={h ? CHART_H - h : 0}
                        width={width()}
                        height={h || CHART_H}
                        rx="1"
                        fill={h ? 'var(--kind-request)' : 'transparent'}
                        stroke={h ? 'none' : 'var(--input)'}
                      >
                        <title>
                          {lbl()} · {numOpt(bar.value)}
                        </title>
                      </rect>
                    )
                  }}
                </For>
                <For each={row.markers}>
                  {pos => (
                    <path d={`M${pos * slot()} 0v${CHART_H}`} stroke="var(--muted-foreground)" stroke-dasharray="3 3" />
                  )}
                </For>
              </svg>
            ) : (
              <span>{t('bottlenecks.noRequests')}</span>
            )}
            <span class="text-right font-mono">
              {numOpt(row.first)} → {numOpt(row.last)}
            </span>
          </div>
        )}
      </For>
      <p class={S.note}>
        {c('scale')} {chart().step > 1 && c('grouped', { count: num(chart().step) })}
      </p>
    </section>
  )
}

export function Tools(props: { data: SessionComparison }) {
  const [limit, setLimit] = createSignal(TOOL_PAGE)
  const more = () => props.data.tools.length - limit()
  const shortened = () =>
    props.data.tools.some(
      x =>
        (x.bytes.a.status === 'partial' && x.bytes.a.shortened)
        || (x.bytes.b.status === 'partial' && x.bytes.b.shortened),
    )
  return (
    <section>
      {head(t('bottlenecks.tools'), c('scope'))}
      {props.data.tools.length === 0 ? (
        <p class={S.note}>{t('bottlenecks.empty')}</p>
      ) : (
        <>
          <p class={S.note}>{c('toolNote')}</p>
          {shortened() && <p class={S.note}>{c('shortened')}</p>}
          <div class="overflow-x-auto">
            <table class="my-2.5 w-full min-w-[760px] text-right tabular-nums" aria-label={t('bottlenecks.tools')}>
              <thead class="bg-secondary text-[12px] text-muted-foreground">
                <tr>
                  <th scope="col" class={`${S.tth} text-left`}>
                    {t('inspector.titles.tool')}
                  </th>
                  <th scope="col" class={S.tth}>
                    {t('common.session')}
                  </th>
                  <For each={TOOL_COLS}>
                    {k => (
                      <th scope="col" class={S.tth}>
                        {k === 'failureRate' ? c('failureRate') : t(`bottlenecks.${k === 'elapsed' ? 'total' : k}`)}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <For each={props.data.tools.slice(0, limit())}>
                {tool => (
                  <tbody>
                    <For each={METRIC_COLS}>
                      {row => (
                        <tr class={row === 'delta' ? 'bg-selection hover:bg-accent' : 'hover:bg-accent'}>
                          {row === 'a' && (
                            <th scope="rowgroup" rowSpan={3} class={S.toolName}>
                              <bdi dir="auto">
                                {tool.name === undefined ? t('bottlenecks.unnamed') : escapeBidi(tool.name)}
                              </bdi>
                            </th>
                          )}
                          <th scope="row" class={`${S.tth} w-[10%] text-right text-muted-foreground`}>
                            {row === 'delta' ? c('delta') : row.toUpperCase()}
                          </th>
                          <For each={TOOL_COLS}>{k => valueCell(k, tool[k], row, undefined, true)}</For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                )}
              </For>
            </table>
          </div>
          {more() > 0 && (
            <Btn class={ACTION_BUTTON} onClick={() => setLimit(n => n + TOOL_PAGE)}>
              {t('bottlenecks.more', { count: num(more()) })}
            </Btn>
          )}
        </>
      )}
    </section>
  )
}
