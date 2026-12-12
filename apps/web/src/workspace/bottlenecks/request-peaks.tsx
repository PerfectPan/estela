import type { projectBottlenecks } from '@rivus/estela-kernel'
import type { WorkspaceState } from '../model/workspace-state.ts'
import { For, Show } from 'solid-js'
import { locale, translate as t } from '@/i18n/locale.ts'
import { priceVersionText } from '@/lib/cost-text.ts'
import { formatInterval, formatNumber, formatTokens, formatUsd } from '@/lib/format.ts'
import { escapeBidi } from '@/lib/preview.ts'
import { hasLedgerRow } from '../model/ledger-model.ts'
import { Jump } from './jump.tsx'

const metrics = ['usd', 'input', 'output', 'duration'] as const

export function RequestPeaks(props: { summary: ReturnType<typeof projectBottlenecks>; state: WorkspaceState }) {
  const number = (value: number) => formatNumber(value, locale())
  const unpriced = () => props.summary.requests - (props.summary.peaks.usd?.count ?? 0)
  return (
    <div class="min-w-0">
      <div class="flex flex-wrap items-center justify-between">
        <h3 class="section-label m-0">{t('bottlenecks.peaks')}</h3>
        <span class="font-mono text-[11px] text-muted-foreground">{priceVersionText(props.summary.version)}</span>
      </div>
      <Show
        when={props.summary.requests > 0}
        fallback={<p class="my-3 text-muted-foreground">{t('bottlenecks.noRequests')}</p>}
      >
        <div class="mt-2 grid grid-cols-[minmax(90px,1fr)_auto_minmax(55px,max-content)_auto] items-center gap-x-3 overflow-x-auto text-right">
          <div class="col-span-full grid h-7 grid-cols-subgrid items-center text-muted-foreground">
            <span class="text-left">{t('bottlenecks.metric')}</span>
            <span>{t('bottlenecks.coverage')}</span>
            <span>{t('bottlenecks.peak')}</span>
            <span>{t('inspector.titles.request')}</span>
          </div>
          <For each={metrics}>
            {key => {
              const peak = () => props.summary.peaks[key]
              const value = (amount: number) =>
                key === 'usd'
                  ? formatUsd(amount, locale())
                  : key === 'duration'
                    ? formatInterval(amount, locale())
                    : formatTokens(amount)
              const model = () => escapeBidi(peak()?.event.payload.model ?? '')
              const ordinal = () => {
                const event = peak()?.event
                const ledger = props.state.model()
                return event && hasLedgerRow(ledger, event) ? ledger.ordinals.get(event.id) : undefined
              }
              return (
                <div class="relative col-span-full grid min-h-[42px] grid-cols-subgrid items-center border-t border-border hover:bg-accent">
                  <div class="min-w-0 text-left">
                    {t(`bottlenecks.${key}`)}
                    <Show when={model()}>
                      <bdi dir="auto" class="block truncate font-mono text-[11px] text-muted-foreground">
                        {model()}
                      </bdi>
                    </Show>
                  </div>
                  <span class="font-mono text-[11px] text-muted-foreground">
                    {number(peak()?.count ?? 0)}/{number(props.summary.requests)}
                  </span>
                  <Show
                    when={peak()}
                    fallback={<span class="col-span-2 text-muted-foreground">{t('cost.unavailable')}</span>}
                  >
                    {current => (
                      <Jump
                        state={props.state}
                        event={current().event}
                        title={model() || t('inspector.titles.request')}
                        class="col-span-2 grid grid-cols-subgrid text-right font-mono text-[11.5px] whitespace-nowrap"
                      >
                        <span>
                          <span class="sr-only">{t(`bottlenecks.${key}`)} </span>
                          {value(current().value)}
                        </span>
                        <span class="text-muted-foreground">{ordinal() ? '#' + ordinal() : t('common.dash')}</span>
                        <span aria-hidden="true" class="absolute inset-0" />
                      </Jump>
                    )}
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
        <Show when={unpriced() > 0}>
          <p class="mt-2 text-muted-foreground">
            {props.summary.peaks.usd
              ? t('cost.partial', { unpriced: number(unpriced()), total: number(props.summary.requests) })
              : t('bottlenecks.unpriced')}
          </p>
        </Show>
      </Show>
      <Show when={props.summary.aggregates > 0}>
        <p class="mt-1 text-muted-foreground">
          {t('bottlenecks.aggregates', { count: number(props.summary.aggregates) })}
        </p>
      </Show>
    </div>
  )
}
