import { Show } from 'solid-js'
import { locale, translate as t } from '@/i18n/locale.ts'
import { formatDuration, formatNumber } from '@/lib/format.ts'
import { TimelineLegend } from './timeline-legend.tsx'

/**
 * "TIMELINE", the selected range and its event count (S6), and the legend. The range text
 * is a live region, so a keyboard user hears the new range after each handle step.
 */
export function TimelineHeader(props: {
  /** Elapsed ms from the session start; `undefined` when the whole session is shown. */
  range?: { from: number; to: number }
  duration: number
  count: number
  onClear: () => void
  open: boolean
  onToggle: () => void
}) {
  const count = () => formatNumber(props.count, locale())
  const text = () => {
    const range = props.range
    if (!range) {
      return t('timeline.rangeAll', { duration: formatDuration(props.duration, locale()), count: count() })
    }
    return t('timeline.rangeSelected', {
      from: formatDuration(range.from, locale()),
      to: formatDuration(range.to, locale()),
      count: count(),
    })
  }
  return (
    <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-5 pt-2">
      <div class="flex min-w-0 flex-1 items-center gap-2.5">
        <h2 class="section-label m-0 text-muted-foreground">{t('timeline.title')}</h2>
        <span
          class="truncate font-mono text-[12px] text-muted-foreground"
          aria-live="polite"
          data-testid="timeline-range"
        >
          {text()}
        </span>
        <Show when={props.range}>
          <button
            type="button"
            class="rounded px-1 text-[12px] text-link hover:underline"
            onClick={() => props.onClear()}
          >
            {t('timeline.clear')}
          </button>
        </Show>
      </div>
      <ul
        hidden={props.open}
        class="order-last m-0 flex w-full shrink-0 list-none flex-wrap items-center gap-x-4 p-0 text-[12px] text-muted-foreground @min-[1080px]:order-none @min-[1080px]:w-auto"
      >
        <TimelineLegend mark={<span class="size-2.5 rounded-[2px] bg-kind-request" />}>
          {t('timeline.legendRequest')}
        </TimelineLegend>
        <TimelineLegend mark={<span class="size-2.5 rounded-full bg-kind-user" />}>
          {t('timeline.legendPrompt')}
        </TimelineLegend>
        <TimelineLegend mark={<span class="size-2.5 rounded-[2px] bg-kind-tool" />}>
          {t('timeline.legendTool')}
        </TimelineLegend>
        <TimelineLegend mark={<span class="size-2.5 rounded-[2px] bg-kind-subagent" />}>
          {t('timeline.legendSubagent')}
        </TimelineLegend>
        <TimelineLegend
          mark={
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M5 1 L9.5 9 H0.5 Z" fill="var(--destructive)" />
            </svg>
          }
        >
          {t('timeline.legendFailed')}
        </TimelineLegend>
        <TimelineLegend mark={<span class="h-3 w-0 border-l-[1.5px] border-dashed border-foreground" />}>
          {t('timeline.legendCompaction')}
        </TimelineLegend>
      </ul>
      <button
        type="button"
        class="flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] border border-input px-2.5 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground"
        aria-expanded={props.open}
        aria-controls="bottlenecks"
        onClick={props.onToggle}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <path d="M1 3h14M1 8h10M1 13h6" />
        </svg>
        {t('bottlenecks.title')}
      </button>
    </div>
  )
}
