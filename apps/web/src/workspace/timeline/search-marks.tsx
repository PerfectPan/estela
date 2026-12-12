import type { TimeScale } from '../model/timeline-scale.ts'
import type { WorkspaceState } from '../model/workspace-state.ts'
import { Show, createMemo } from 'solid-js'
import { translate as t } from '@/i18n/locale.ts'
import { xOf } from '../model/timeline-scale.ts'
import { LAYOUT } from './timeline-layout.ts'

/** One path across all lanes, with one tick per occupied pixel even for out-of-order events. */
export function SearchMarks(props: { search: WorkspaceState['search']; scale: TimeScale; top: number }) {
  const ticks = createMemo(() => {
    const columns = new Set<number>()
    const scale = props.scale
    for (const { event } of props.search.matches()) {
      if (event.ts > 0) {
        columns.add(Math.round(xOf(scale, event.ts)))
      }
    }
    return Array.from(columns, x => `M${x} -3v6`).join('')
  })
  const active = () => {
    const hit = props.search.current()
    return hit && hit.event.ts > 0 ? hit.event : undefined
  }
  return (
    <g transform={`translate(0 ${props.top + 8})`} pointer-events="none" aria-hidden="true">
      <text x={LAYOUT.labelX} y="4" class="font-sans" font-size="12" fill="var(--muted-foreground)">
        {t('find.matches')}
      </text>
      <path d={ticks()} stroke="var(--muted-foreground)" stroke-width="1.5" data-marker="search" />
      <Show when={active()}>
        {event => (
          <circle
            cx={xOf(props.scale, event().ts)}
            cy="0"
            r="4"
            fill="var(--kind-request)"
            stroke="var(--background)"
            stroke-width="1.5"
            data-marker="search-current"
          />
        )}
      </Show>
    </g>
  )
}
