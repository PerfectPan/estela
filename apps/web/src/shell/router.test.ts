import { expect, it } from 'vite-plus/test'
import { comparisonHash, parseRoute } from './router.ts'

const a = 'a'.repeat(24)
const b = '1234567890'.repeat(2) + 'cdef'

it('round-trips the order of two different catalog ids', () => {
  expect(parseRoute(comparisonHash(a, b))).toEqual({ name: 'compare', ids: [a, b] })
  expect(parseRoute(comparisonHash(b, a))).toEqual({ name: 'compare', ids: [b, a] })
  expect(parseRoute(comparisonHash(a, a))).toEqual({ name: 'browser', problem: 'same' })
  expect(parseRoute(`#/s/${a}`)).toEqual({ name: 'workspace', traceId: a })
})

it('rejects missing, extra, aliased and path-like comparison parameters before loading', () => {
  for (const suffix of [
    '',
    '/',
    `/${a}`,
    `/${a}/`,
    `/${a}/${b}/extra`,
    `/${a}/${b}?query`,
    `/current/${a}`,
    `/${a}/%E0`,
    `/${a}/%2Ftmp%2Flog`,
    `/${a}/../log`,
    `/${a}/${'b'.repeat(25)}`,
  ]) {
    expect(parseRoute('#/compare' + suffix)).toEqual({ name: 'browser', problem: 'invalid' })
  }
})
