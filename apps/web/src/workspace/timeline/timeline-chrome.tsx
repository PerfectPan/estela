import type { JSX } from 'solid-js'
import { Btn, Icon } from '@/components/common.tsx'
import { dur } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import * as tm from '../model/timeline-model.ts'

export type BrushEdge = 'from' | 'to'
const L = tm.LAYOUT

const S = {
  legend:
    'order-last m-0 flex w-full shrink-0 list-none flex-wrap items-center gap-x-4 p-0 text-[12px] text-muted-foreground @min-[1080px]:order-none @min-[1080px]:w-auto',
  bnBtn:
    'flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] border border-input px-2.5 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
  // prettier-ignore
  handle: {
    y: L.handleY, width: '6', height: '18', rx: '3', fill: 'var(--muted)', stroke: 'var(--kind-request)',
    'stroke-width': '1.2', class: 'cursor-ew-resize outline-none', tabindex: 0, role: 'slider', 'aria-orientation': 'horizontal',
  } as const,
} as const

const legendItem = (mark: JSX.Element, label: string) => (
  <li class="flex items-center gap-1.5 whitespace-nowrap">
    <span class="flex items-center" aria-hidden="true">
      {mark}
    </span>
    <span>{label}</span>
  </li>
)

function TimelineLegend(props: { hidden: boolean }) {
  return (
    <ul hidden={props.hidden} class={S.legend}>
      {legendItem(<span class="size-2.5 rounded-[2px] bg-kind-request" />, t('timeline.legendRequest'))}
      {legendItem(<span class="size-2.5 rounded-full bg-kind-user" />, t('timeline.legendPrompt'))}
      {legendItem(<span class="size-2.5 rounded-[2px] bg-kind-tool" />, t('timeline.legendTool'))}
      {legendItem(<span class="size-2.5 rounded-[2px] bg-kind-subagent" />, t('timeline.legendSubagent'))}
      {legendItem(
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M5 1 L9.5 9 H0.5 Z" fill="var(--destructive)" />
        </svg>,
        t('timeline.legendFailed'),
      )}
      {legendItem(
        <span class="h-3 w-0 border-l-[1.5px] border-dashed border-foreground" />,
        t('timeline.legendCompaction'),
      )}
    </ul>
  )
}

export function TimelineHeader(props: {
  rangeText: string
  hasRange: boolean
  open: boolean
  onClearRange: () => void
  onToggleBottlenecks: () => void
}) {
  return (
    <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-5 pt-2">
      <div class="flex min-w-0 flex-1 items-center gap-2.5">
        <h2 class="section-label m-0 text-muted-foreground">{t('timeline.title')}</h2>
        <span
          class="truncate font-mono text-[12px] text-muted-foreground"
          aria-live="polite"
          data-testid="timeline-range"
        >
          {props.rangeText}
        </span>
        {props.hasRange && (
          <Btn class="rounded px-1 text-[12px] text-link hover:underline" onClick={props.onClearRange}>
            {t('timeline.clear')}
          </Btn>
        )}
      </div>
      <TimelineLegend hidden={props.open} />
      <Btn class={S.bnBtn} aria-expanded={props.open} aria-controls="bottlenecks" onClick={props.onToggleBottlenecks}>
        <Icon name="bars" size={14} strokeWidth="2" />
        {t('bottlenecks.title')}
      </Btn>
    </div>
  )
}

export function BrushHandle(props: {
  edge: BrushEdge
  scale: tm.TimeScale
  edges: tm.TimeRange
  active: boolean
  bottom: number
  onDown: (edge: BrushEdge, e: PointerEvent) => void
  onKey: (edge: BrushEdge, e: KeyboardEvent) => void
}) {
  const x = () => tm.xOf(props.scale, props.edges[props.edge])
  const now = () => props.edges[props.edge] - props.scale.start
  return (
    <g class="brush-handle" data-idle={props.active ? 'false' : 'true'}>
      {props.active && (
        <line
          x1={x()}
          y1="10"
          x2={x()}
          y2={props.bottom - 2}
          stroke="var(--kind-request)"
          stroke-width="1"
          stroke-opacity="0.7"
        />
      )}
      <rect
        {...S.handle}
        x={x() - 3}
        aria-label={t(props.edge === 'from' ? 'timeline.rangeStart' : 'timeline.rangeEnd')}
        aria-valuemin={0}
        aria-valuemax={Math.round(props.scale.end - props.scale.start)}
        aria-valuenow={Math.round(now())}
        aria-valuetext={dur(now())}
        data-testid={`brush-${props.edge}`}
        onPointerDown={e => props.onDown(props.edge, e)}
        onKeyDown={e => props.onKey(props.edge, e)}
      />
    </g>
  )
}
