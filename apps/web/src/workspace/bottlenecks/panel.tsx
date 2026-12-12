import type { WorkspaceState } from '../model/workspace-state.ts'
import { projectBottlenecks } from '@rivus/estela-kernel'
import { Show, createMemo } from 'solid-js'
import { locale, translate as t } from '@/i18n/locale.ts'
import { formatNumber } from '@/lib/format.ts'
import { RequestPeaks } from './request-peaks.tsx'
import { ToolTable } from './tool-table.tsx'

export function Bottlenecks(props: { state: WorkspaceState }) {
  const state = props.state
  // Why: measuring output walks the visible bytes. Only an open panel needs that work on a live snapshot.
  const summary = createMemo(() => {
    const { trace, results } = state.model()
    return projectBottlenecks(trace, state.cost(), results)
  })
  const shortened = () => [...summary().tools.values()].some(tool => tool.output?.shortened)
  return (
    <section
      id="bottlenecks"
      aria-label={t('bottlenecks.title')}
      class="mt-2 grid min-h-0 gap-4 overflow-auto border-t border-border bg-secondary px-5 py-3 text-[12px] @min-[1240px]:grid-cols-[minmax(0,1fr)_360px] @min-[1240px]:gap-6"
    >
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
          <ToolTable tools={summary().tools} state={state} />
          <p class="mt-2 leading-relaxed text-muted-foreground">
            {t('bottlenecks.basis')}
            <Show when={shortened()}> {t('bottlenecks.capped')}</Show>
          </p>
        </Show>
        <Show when={summary().unpairedResults > 0}>
          <p class="mt-1 text-muted-foreground">
            {t('bottlenecks.unmatched', {
              count: formatNumber(summary().unpairedResults, locale()),
              failed: formatNumber(summary().unpairedFailures, locale()),
            })}
          </p>
        </Show>
      </div>
      <RequestPeaks summary={summary()} state={state} />
    </section>
  )
}
