import type { SessionComparison } from '@rivus/estela-kernel'
import { For } from 'solid-js'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { translate as t } from '@/i18n/locale.ts'
import { priceVersionText, costBasisText } from '@/lib/cost-text.ts'
import { ValueCell } from './value-cell.tsx'

const columns = ['a', 'b', 'delta'] as const
const totals = [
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
const peaks = ['input', 'output', 'duration', 'usd'] as const

function label(field: keyof SessionComparison['totals']) {
  switch (field) {
    case 'input':
    case 'output':
    case 'duration':
    case 'usd':
      return t(`bottlenecks.${field}`)
    case 'turns':
      return t('browser.turns')
    case 'compactions':
      return t('timeline.compactionsLabel')
    case 'failedTools':
      return c('failed')
    default:
      return c(field)
  }
}

export function Metrics(props: { data: SessionComparison; section: 'totals' | 'peaks' }) {
  const summary = props.section === 'totals'
  const title = () => c(summary ? 'summary' : 'peaks')
  const rows = () =>
    summary
      ? totals.map(key => ({ key, metric: props.data.totals[key] }))
      : peaks.map(key => ({ key, metric: props.data.peaks[key] }))
  return (
    <section class="min-w-0">
      <div class="compare-heading">
        <h2>{title()}</h2>
        <span title={costBasisText(props.data.version)}>{priceVersionText(props.data.version)}</span>
      </div>
      <div class="overflow-x-auto">
        <table class="compare-table" aria-label={title()}>
          <thead>
            <tr>
              <th scope="col">{c('metric')}</th>
              <th scope="col">A</th>
              <th scope="col">B</th>
              <th scope="col">{c('delta')}</th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {row => (
                <tr>
                  <th scope="row">{label(row.key)}</th>
                  <For each={columns}>
                    {column => (
                      <ValueCell
                        field={row.key}
                        metric={row.metric}
                        column={column}
                        basis={
                          summary && row.key === 'duration' && column !== 'delta'
                            ? c(props.data[column].durationBasis ?? 'mixed')
                            : undefined
                        }
                      />
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <p class="compare-note">{summary ? c('basis') : t('bottlenecks.missing')}</p>
    </section>
  )
}
