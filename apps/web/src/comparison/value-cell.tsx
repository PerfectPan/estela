import type { SessionComparison } from '@rivus/estela-kernel'
import { Show } from 'solid-js'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { locale, translate as t } from '@/i18n/locale.ts'
import {
  formatByteCount,
  formatFailureRate,
  formatInterval,
  formatNumber,
  formatPoints,
  formatTokensPerSecond,
  formatUsd,
} from '@/lib/format.ts'

type Metric = SessionComparison['totals']['input']
type Key = keyof SessionComparison['totals'] | Exclude<keyof SessionComparison['tools'][number], 'name'>

function amount(key: Key, value: number, delta: boolean): string {
  switch (key) {
    case 'bytes':
      return formatByteCount(value, locale())
    case 'usd':
      return formatUsd(value, locale())
    case 'cache':
    case 'failureRate':
      return delta ? c('points', { value: formatPoints(value, locale()) }) : formatFailureRate(value, locale())
    case 'duration':
    case 'elapsed':
      return formatInterval(value, locale())
    case 'speed':
      return formatTokensPerSecond(value, locale())
    default:
      return formatNumber(value, locale())
  }
}

export function ValueCell(props: { field: Key; metric: Metric; column: 'a' | 'b' | 'delta'; basis?: string }) {
  const item = () => (props.column === 'delta' ? undefined : props.metric[props.column])
  const value = () => (props.column === 'delta' ? props.metric.delta : item()?.value)
  const text = () => {
    const number = value()
    if (number === undefined) {
      return t('common.dash')
    }
    const delta = props.column === 'delta'
    const sign = delta && number !== 0 ? (number > 0 ? '+' : '−') : ''
    return sign + amount(props.field, Math.abs(number), delta) + (item()?.shortened ? '*' : '')
  }
  const note = () => {
    const partial = item()?.partial
    if (!partial) {
      return
    }
    const { total, recorded } = partial
    if (props.field === 'usd') {
      return c('unpriced', { count: formatNumber(total - recorded, locale()), total: formatNumber(total, locale()) })
    }
    if (value() !== undefined) {
      return c('coverage', { count: formatNumber(recorded, locale()), total: formatNumber(total, locale()) })
    }
  }

  return (
    <td data-missing={value() === undefined} data-column={props.column}>
      {text()}
      <Show when={value() !== undefined && props.basis}>{label => <small> {label()}</small>}</Show>
      <Show when={note()}>{detail => <small> {detail()}</small>}</Show>
    </td>
  )
}
