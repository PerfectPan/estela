import type { SessionComparison } from '@rivus/estela-kernel'

export type ContextSeries = SessionComparison['a']['context']

const MAX_BARS = 120

/** Use the same request buckets on both sides so a shorter series ends earlier and a single peak survives. */
export function chartData(a: ContextSeries, b: ContextSeries) {
  const length = Math.max(a.input.length, b.input.length)
  const step = Math.max(1, Math.ceil(length / MAX_BARS))
  let peak = 0
  function series({ input, compactions }: ContextSeries) {
    const bars: { from: number; to: number; value: number | undefined }[] = []
    for (let index = 0; index < input.length; index += step) {
      const end = Math.min(input.length, index + step)
      let value: number | undefined
      for (let at = index; at < end; at++) {
        const sample = input[at]
        if (sample !== undefined && (value === undefined || sample > value)) {
          value = sample
          peak = Math.max(peak, value)
        }
      }
      bars.push({ from: index + 1, to: end, value })
    }
    const markers = [...new Set(compactions.map(position => Math.round(position / step)))]
    return { bars, markers, first: input[0], last: input.at(-1) }
  }
  const rows = [series(a), series(b)]
  return { rows, step, peak, slots: Math.max(1, Math.ceil(length / step)) }
}
