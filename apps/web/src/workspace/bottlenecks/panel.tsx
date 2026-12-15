import { projectBottlenecks, type ToolBreakdown, type TraceEvent } from '@rivus/estela-kernel'
import type { JSX } from 'solid-js'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { Btn, Icon } from '@/components/common.tsx'
import { byteCount, bytes, dash, failureRate, interval, num, numOpt, usd } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import { priceVersionText } from '@/lib/cost-text.ts'
import { escapeBidi } from '@/lib/event-text.ts'
import * as fmt from '@/lib/format.ts'
import { hasLedgerRow } from '../model/ledger-model.ts'
import type { WorkspaceState } from '../model/workspace-state.ts'

const cols = {
  calls: x => x.calls,
  paired: x => x.paired,
  failures: x => (x.status === 'paired' ? x.failures.count : undefined),
  timed: x => (x.status === 'paired' ? x.timing?.count : undefined),
  total: x => (x.status === 'paired' ? x.timing?.totalMs : undefined),
  average: x => (x.status === 'paired' ? x.timing?.averageMs : undefined),
  slowest: x => (x.status === 'paired' ? x.timing?.maxMs : undefined),
  bytes: x => (x.status === 'paired' ? x.output?.bytes : undefined),
  largest: x => (x.status === 'paired' ? x.output?.largestBytes : undefined),
} satisfies Record<string, (tool: ToolBreakdown) => number | undefined>

type Col = keyof typeof cols
const COL_KEYS = Object.keys(cols) as Col[]
const PEAKS = ['usd', 'input', 'output', 'duration'] as const
const PAGE = 25

const S = {
  sec: 'mt-2 grid min-h-0 gap-4 overflow-auto border-t border-border bg-secondary px-5 py-3 text-[12px] @min-[1240px]:grid-cols-[minmax(0,1fr)_360px] @min-[1240px]:gap-6',
  jump: 'rounded-sm enabled:cursor-pointer enabled:underline enabled:decoration-dotted enabled:underline-offset-4 enabled:hover:text-link enabled:hover:decoration-solid focus-visible:outline-2 focus-visible:outline-link',
  tr: 'group font-mono text-[11.5px] hover:bg-accent [&>td]:border-t [&>td]:border-border [&>td]:px-2',
  th: 'sticky left-0 z-[1] min-w-[120px] border-t border-border bg-secondary pr-2 text-left font-medium group-hover:bg-accent',
  nameBtn: 'block h-[33px] w-full max-w-[200px] truncate text-left',
  sortBtn: 'inline-flex h-7 cursor-pointer items-center justify-end gap-1 hover:text-foreground',
  peakGrid:
    'mt-2 grid grid-cols-[minmax(90px,1fr)_auto_minmax(55px,max-content)_auto] items-center gap-x-3 overflow-x-auto text-right',
  peakRow:
    'relative col-span-full grid min-h-[42px] grid-cols-subgrid items-center border-t border-border hover:bg-accent',
  peakJump: 'col-span-2 grid grid-cols-subgrid text-right font-mono text-[11.5px] whitespace-nowrap',
} as const

export function Bottlenecks(props: { state: WorkspaceState }) {
  const s = props.state
  const summary = createMemo(() => projectBottlenecks(s.model().trace, s.cost(), s.model().results))
  const [col, setCol] = createSignal<Col>('calls')
  const [asc, setAsc] = createSignal(false)
  const [limit, setLimit] = createSignal(PAGE)

  const jump = (ev: () => TraceEvent, title: () => string, body: () => JSX.Element, cls?: string) => {
    const ok = () => hasLedgerRow(s.model(), ev())
    return (
      <Btn
        class={fmt.cx(S.jump, cls)}
        title={ok() ? title() : t('bottlenecks.noTarget')}
        disabled={!ok()}
        onClick={() => s.revealEvent(ev())}
      >
        {body()}
      </Btn>
    )
  }

  const sorted = createMemo(() => {
    const [val, dir] = [cols[col()], asc() ? 1 : -1]
    return [...summary().tools.entries()].sort(([, a], [, b]) => {
      const [l, r] = [val(a), val(b)]
      return l === undefined || r === undefined ? Number(l === undefined) - Number(r === undefined) : (l - r) * dir
    })
  })
  const highest = createMemo(() => {
    const val = cols[col()]
    const top = asc() ? sorted().findLast(([, tool]) => val(tool) !== undefined) : sorted()[0]
    return top && val(top[1])
  })
  const rel = (tool: ToolBreakdown) => {
    const [max, amt] = [highest(), cols[col()](tool)]
    return max && amt !== undefined ? amt / max : 0
  }
  const shortened = () => [...summary().tools.values()].some(x => x.status === 'paired' && x.output?.shortened)
  const unpriced = () => summary().requests - (summary().peaks.usd?.count ?? 0)

  const sortedNames = createMemo(() =>
    sorted()
      .slice(0, limit())
      .map(([name]) => name),
  )

  const toolRow = (rawName: string | undefined) => {
    const tool = () => summary().tools.get(rawName)
    const name = () => (rawName === undefined ? t('bottlenecks.unnamed') : escapeBidi(rawName))
    const p = () => {
      const cur = tool()
      return cur?.status === 'paired' ? cur : undefined
    }
    const fText = () => {
      const cur = p()
      return cur ? `${num(cur.failures.count)} (${failureRate(cur.failures.rate)})` : dash()
    }
    const fail = () => {
      const cur = p()
      return cur?.failures.status === 'some' ? cur.failures.first : undefined
    }
    const tm = () => p()?.timing
    const out = () => p()?.output
    const cov = () => {
      const [cur, curOut] = [tool(), out()]
      return (
        cur
        && curOut
        && t('bottlenecks.outputCoverage', {
          value: byteCount(curOut.bytes),
          count: num(curOut.count),
          total: num(cur.paired),
        })
      )
    }
    const bTxt = (n: number) => `${bytes(n)}${out()?.shortened ? '*' : ''}`
    return (
      <Show when={tool()}>
        {cur => (
          <tr class={S.tr}>
            <th scope="row" class={S.th}>
              {jump(
                () => cur().first,
                () => t('bottlenecks.first', { name: name() }),
                () => (
                  <bdi dir="auto">{name()}</bdi>
                ),
                S.nameBtn,
              )}
              <span class="absolute bottom-0 left-0 h-0.5 bg-kind-tool" style={{ width: `${rel(cur()) * 100}%` }} />
            </th>
            <td>{num(cur().calls)}</td>
            <td>{num(cur().paired)}</td>
            <td>
              <Show when={fail()} fallback={fText()}>
                {f =>
                  jump(
                    f,
                    () => t('bottlenecks.failure', { name: name() }),
                    () => (
                      <>
                        <Icon name="warning" size={13} />
                        {fText()}
                      </>
                    ),
                    'inline-flex items-center gap-1 text-destructive',
                  )
                }
              </Show>
            </td>
            <td>{numOpt(tm()?.count)}</td>
            <td>{fmt.formatOptional(tm()?.totalMs, interval, dash())}</td>
            <td>{fmt.formatOptional(tm()?.averageMs, interval, dash())}</td>
            <td>
              <Show when={tm()} fallback={dash()}>
                {tCur =>
                  jump(
                    () => tCur().slowest,
                    () => t('bottlenecks.slow', { name: name() }),
                    () => interval(tCur().maxMs),
                  )
                }
              </Show>
            </td>
            <td title={cov()}>
              <Show when={out()} fallback={dash()}>
                {oCur => (
                  <>
                    {bTxt(oCur().bytes)}
                    {oCur().count < cur().paired && (
                      <span class="ml-1 text-muted-foreground">
                        ({num(oCur().count)}/{num(cur().paired)})
                      </span>
                    )}
                  </>
                )}
              </Show>
            </td>
            <td>
              <Show when={out()} fallback={dash()}>
                {oCur =>
                  jump(
                    () => oCur().largest,
                    () => t('bottlenecks.large', { name: name(), size: byteCount(oCur().largestBytes) }),
                    () => bTxt(oCur().largestBytes),
                  )
                }
              </Show>
            </td>
          </tr>
        )}
      </Show>
    )
  }

  return (
    <section id="bottlenecks" aria-label={t('bottlenecks.title')} class={S.sec}>
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 class="section-label m-0">{t('bottlenecks.tools')}</h3>
          <span class="text-muted-foreground">{t('bottlenecks.scope')}</span>
          <span class="ml-auto text-muted-foreground">{t('bottlenecks.missing')}</span>
        </div>
        <Show
          when={summary().tools.size > 0}
          fallback={<p class="my-3 text-muted-foreground">{t('bottlenecks.empty')}</p>}
        >
          <div class="mt-2 max-h-[198px] overflow-auto">
            <table
              class="w-full border-separate text-right whitespace-nowrap [border-spacing:0]"
              aria-label={t('bottlenecks.tools')}
            >
              <thead class="sticky top-0 z-10 bg-secondary text-muted-foreground">
                <tr>
                  <th scope="col" class="sticky left-0 bg-secondary pr-2 text-left font-medium">
                    {t('timeline.legendTool')}
                  </th>
                  <For each={COL_KEYS}>
                    {k => (
                      <th
                        scope="col"
                        class="px-2 font-medium"
                        aria-sort={col() === k ? (asc() ? 'ascending' : 'descending') : undefined}
                      >
                        <Btn
                          class={S.sortBtn}
                          classList={{ 'text-foreground': col() === k }}
                          onClick={() => (setAsc(k === col() && !asc()), setCol(k))}
                        >
                          {t(`bottlenecks.${k}`)}
                          {col() === k && <Icon name="chevronDown" size={12} class={asc() ? 'rotate-180' : ''} />}
                        </Btn>
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={sortedNames()}>{name => toolRow(name)}</For>
              </tbody>
            </table>
            {limit() < summary().tools.size && (
              <Btn class="sticky left-0 py-2 text-link hover:underline" onClick={() => setLimit(n => n + PAGE)}>
                {t('bottlenecks.more', { count: num(summary().tools.size - limit()) })}
              </Btn>
            )}
          </div>
          <p class="mt-2 leading-relaxed text-muted-foreground">
            {t('bottlenecks.basis')}
            {shortened() && ` ${t('bottlenecks.capped')}`}
          </p>
        </Show>
        {summary().unpairedResults > 0 && (
          <p class="mt-1 text-muted-foreground">
            {t('bottlenecks.unmatched', {
              count: num(summary().unpairedResults),
              failed: num(summary().unpairedFailures),
            })}
          </p>
        )}
      </div>
      <div class="min-w-0">
        <div class="flex flex-wrap items-center justify-between">
          <h3 class="section-label m-0">{t('bottlenecks.peaks')}</h3>
          <span class="font-mono text-[11px] text-muted-foreground">{priceVersionText(summary().version)}</span>
        </div>
        <Show
          when={summary().requests > 0}
          fallback={<p class="my-3 text-muted-foreground">{t('bottlenecks.noRequests')}</p>}
        >
          <div class={S.peakGrid}>
            <div class="col-span-full grid h-7 grid-cols-subgrid items-center text-muted-foreground">
              <span class="text-left">{t('bottlenecks.metric')}</span>
              <span>{t('bottlenecks.coverage')}</span>
              <span>{t('bottlenecks.peak')}</span>
              <span>{t('inspector.titles.request')}</span>
            </div>
            <For each={PEAKS}>
              {k => {
                const peak = () => summary().peaks[k]
                const val = (a: number) => (k === 'usd' ? usd(a) : k === 'duration' ? interval(a) : fmt.formatTokens(a))
                const model = () => escapeBidi(peak()?.event.payload.model ?? '')
                const ord = () => {
                  const e = peak()?.event
                  return e && hasLedgerRow(s.model(), e) ? s.model().ordinals.get(e.id) : undefined
                }
                return (
                  <div class={S.peakRow}>
                    <div class="min-w-0 text-left">
                      {t(`bottlenecks.${k}`)}
                      {model() && (
                        <bdi dir="auto" class="block truncate font-mono text-[11px] text-muted-foreground">
                          {model()}
                        </bdi>
                      )}
                    </div>
                    <span class="font-mono text-[11px] text-muted-foreground">
                      {num(peak()?.count ?? 0)}/{num(summary().requests)}
                    </span>
                    <Show
                      when={peak()}
                      fallback={<span class="col-span-2 text-muted-foreground">{t('cost.unavailable')}</span>}
                    >
                      {pCur =>
                        jump(
                          () => pCur().event,
                          () => model() || t('inspector.titles.request'),
                          () => (
                            <>
                              <span>
                                <span class="sr-only">{t(`bottlenecks.${k}`)} </span>
                                {val(pCur().value)}
                              </span>
                              <span class="text-muted-foreground">{ord() ? `#${ord()}` : dash()}</span>
                              <span aria-hidden="true" class="absolute inset-0" />
                            </>
                          ),
                          S.peakJump,
                        )
                      }
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
          {unpriced() > 0 && (
            <p class="mt-2 text-muted-foreground">
              {summary().peaks.usd
                ? t('cost.partial', { unpriced: num(unpriced()), total: num(summary().requests) })
                : t('bottlenecks.unpriced')}
            </p>
          )}
        </Show>
        {summary().aggregates > 0 && (
          <p class="mt-1 text-muted-foreground">{t('bottlenecks.aggregates', { count: num(summary().aggregates) })}</p>
        )}
      </div>
    </section>
  )
}
