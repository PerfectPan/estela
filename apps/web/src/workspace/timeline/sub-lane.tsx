import type { LaneDraw } from './timeline-data.ts'
import type { Bar, TimeScale } from '@/workspace/model/timeline-scale.ts'
import { For, Show, createMemo } from 'solid-js'
import { translate as t } from '@/i18n/locale.ts'
import { escapeBidi } from '@/lib/preview.ts'
import { barHolding, bucketBars, xOf } from '@/workspace/model/timeline-scale.ts'
import { LAYOUT } from './timeline-layout.ts'
import { FailedMarks } from './failed-marks.tsx'

/** Requests closer than this many px share one bar. */
const BAR_GAP = 5

/** A bucket's bar is wider the more requests it holds. */
function barWidth(bar: Bar): number {
  return Math.min(7, 3 + bar.count)
}

/**
 * The highlight ring around one bar: the compare pick is dashed, the selection solid. A plain function
 * returning JSX keeps the rects in the same `<g>` the bars draw into.
 */
const ring = (bar: Bar, y: number, stroke: string, dashed?: boolean, testId?: string) => (
  <rect
    x={bar.x - 2.5}
    y={y - 6.5}
    width={barWidth(bar) + 5}
    height="13"
    rx="3"
    fill="none"
    stroke={stroke}
    stroke-width="1.25"
    stroke-dasharray={dashed ? '2 2' : undefined}
    data-testid={testId}
  />
)

export function SubLane(props: {
  draw: LaneDraw
  index: number
  scale: TimeScale
  fit: (text: string, width: number) => string
  selectedId?: string
  /** The request the selected one is compared with, drawn with a dashed ring. */
  compareId?: string
}) {
  const y = () => LAYOUT.firstLane + LAYOUT.laneStep * props.index
  const bars = createMemo(() => bucketBars(props.draw.bars, props.scale, BAR_GAP))
  const barOf = (id: string | undefined) => barHolding(bars(), props.draw.bars, id, props.scale, BAR_GAP)
  const selected = createMemo(() => barOf(props.selectedId))
  const compared = createMemo(() => (props.compareId === props.selectedId ? undefined : barOf(props.compareId)))
  const name = () => escapeBidi(props.draw.lane.title ?? props.draw.lane.id)
  const title = () => (props.draw.lane.unavailable ? t('timeline.laneUnavailable', { title: name() }) : name())
  const label = () => props.fit(title(), props.scale.x0 - LAYOUT.labelX - 12)
  const span = () => {
    const { from, to } = props.draw
    if (from === undefined || to === undefined) {
      return undefined
    }
    const x = xOf(props.scale, from)
    return { x, width: Math.max(4, xOf(props.scale, to) - x) }
  }
  return (
    <g data-lane={props.draw.lane.id}>
      <text x={LAYOUT.labelX} y={y() + 4} class="font-sans" font-size="12" fill="var(--muted-foreground)">
        <title>{props.draw.lane.unavailable ? `${title()}\n${t('timeline.laneUnavailableNote')}` : title()}</title>
        {label()}
      </text>
      <line x1={props.scale.x0} y1={y()} x2={props.scale.x1} y2={y()} stroke="var(--border)" />
      <Show when={span()}>
        {box => (
          <rect
            x={box().x}
            y={y() - 7}
            width={box().width}
            height="14"
            rx="3"
            fill="var(--kind-subagent)"
            fill-opacity="0.22"
          />
        )}
      </Show>
      <For each={bars()}>
        {bar => (
          <rect
            x={bar.x}
            y={y() - 4}
            width={barWidth(bar)}
            height="8"
            rx="2"
            fill="var(--kind-subagent)"
            data-marker="subagent-request"
          />
        )}
      </For>
      <Show when={compared()}>{bar => ring(bar(), y(), 'var(--muted-foreground)', true, 'compare-ring')}</Show>
      <Show when={selected()}>{bar => ring(bar(), y(), 'var(--foreground)')}</Show>
      <Show when={props.draw.spawn}>
        {spawn => (
          <path
            d={`M${xOf(props.scale, spawn().ts)} 82 V${y() - 7}`}
            stroke="var(--kind-subagent)"
            stroke-width="1"
            stroke-dasharray="2 3"
          />
        )}
      </Show>
      <FailedMarks marks={props.draw.failed} scale={props.scale} y={y() - 13} size={7} />
    </g>
  )
}
