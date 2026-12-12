import { expect, it } from 'vite-plus/test'
import { chartData } from './chart.ts'

it('keeps gaps, real zeroes and compaction boundaries on a shared request axis', () => {
  const chart = chartData({ input: [0, undefined, 2], compactions: [2] }, { input: [12], compactions: [] })
  expect(chart).toMatchObject({ step: 1, slots: 3, peak: 12 })
  expect(chart.rows[0]?.bars.map(bar => bar.value)).toEqual([0, undefined, 2])
  expect(chart.rows[0]?.markers).toEqual([2])
  expect(chart.rows[1]?.bars).toEqual([{ from: 1, to: 1, value: 12 }])
})

it('bounds the chart, keeping peaks inside groups, incomplete endpoints and missing groups', () => {
  const input = Array.from({ length: 1199 }, (_, i) => (i === 888 ? 1_000_000 : i))
  const chart = chartData({ input, compactions: [1, 2, 3, 1199] }, { input: [undefined, undefined], compactions: [] })
  expect(chart.slots).toBe(120)
  expect(chart.peak).toBe(1_000_000)
  expect(chart.rows[0]?.bars[88]).toEqual({ from: 881, to: 890, value: chart.peak })
  expect(chart.rows[0]?.bars.at(-1)).toEqual({ from: 1191, to: 1199, value: 1198 })
  expect(chart.rows[0]?.markers).toEqual([0, 120])
  expect(chart.rows[1]?.bars[0]?.value).toBeUndefined()
})
