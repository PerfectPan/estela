import type { JSX } from 'solid-js'
import { createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { Btn, Icon } from '@/components/common.tsx'
import { dur, num } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import { elRef } from '@/lib/format.ts'
import { Bottlenecks } from '../bottlenecks/panel.tsx'
import * as tm from '../model/timeline-model.ts'
import type { WorkspaceState } from '../model/workspace-state.ts'
import { CompactionLayer, MainLane, SearchMarks, SubLane, TimelineAxis } from './timeline-marks.tsx'

type Edge = 'from' | 'to'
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

const labelFont = (el?: Element) =>
  typeof document === 'undefined'
    ? '12px sans-serif'
    : `12px ${getComputedStyle(el?.isConnected ? el : document.body).fontFamily}`

function trackDrag(target: Element, event: PointerEvent, onMove: (move: Event) => void, onEnd: () => void): void {
  target.setPointerCapture(event.pointerId)
  const end = () => {
    target.removeEventListener('pointermove', onMove)
    target.removeEventListener('pointerup', end)
    target.removeEventListener('pointercancel', end)
    onEnd()
  }
  target.addEventListener('pointermove', onMove)
  target.addEventListener('pointerup', end)
  target.addEventListener('pointercancel', end)
}

export function Timeline(props: { state: WorkspaceState; compareId?: string }) {
  const s = props.state
  const [host, svg] = [elRef<HTMLDivElement>(), elRef<SVGSVGElement>()]
  const [panel, setPanel] = createSignal<'timeline' | 'bottlenecks'>('timeline')
  const open = () => panel() === 'bottlenecks'
  const [width, setWidth] = createSignal(1440)
  const [fontSource, setFontSource] = createSignal<HTMLElement>()
  onMount(() => {
    setFontSource(host.el)
    const obs = new ResizeObserver(entries => setWidth(Math.max(480, Math.round(entries[0]!.contentRect.width))))
    if (host.el) {
      obs.observe(host.el)
    }
    onCleanup(() => obs.disconnect())
  })

  const data = () => s.timeline()
  const measureLabel = (text: string) => tm.measureText(text, labelFont(fontSource()))
  const subs = createMemo(() => data().subs.slice(0, L.maxSubLanes))
  const plotStart = createMemo(() => {
    const widest = Math.max(
      measureLabel(t('timeline.mainAgent')),
      ...subs().map(d => measureLabel(d.lane.title ?? d.lane.id)),
    )
    return Math.min(L.maxX0, Math.max(L.x0, L.labelX + widest + 16))
  })
  const scale = createMemo(() => tm.makeScale(data().start, data().end, plotStart(), width() - L.right))
  const extra = () => data().subs.length - subs().length
  const bottom = createMemo(() => tm.axisTop(subs().length, extra() > 0))
  const axis = () => bottom() + (s.search.pattern() ? 18 : 0)
  const height = () => axis() + 22
  const range = () => (tm.isFullRange(s.range(), scale()) ? undefined : s.range())
  const edges = () => range() ?? { from: scale().start, to: scale().end }
  const compactions = createMemo(() =>
    [data().main, ...data().subs].flatMap(d => d.compactions).toSorted((a, b) => a.ts - b.ts),
  )
  const localX = (e: PointerEvent) => e.clientX - svg.el!.getBoundingClientRect().left
  const localY = (e: PointerEvent) => e.clientY - svg.el!.getBoundingClientRect().top
  const commit = (next: tm.TimeRange) => s.setRange(tm.isFullRange(next, scale()) ? undefined : next)
  const elapsed = (ts: number) => ts - scale().start
  const laneAt = (y: number) =>
    subs().length === 0 || y < L.firstLane - L.laneStep / 2
      ? data().main
      : subs()[Math.round((y - L.firstLane) / L.laneStep)]

  function nearestRequest(lane: tm.LaneDraw, x: number): string | undefined {
    let best: { id: string; gap: number } | undefined
    for (const bar of lane.bars) {
      const gap = Math.abs(tm.xOf(scale(), bar.ts) - x)
      if (gap <= 4 && (!best || gap < best.gap)) {
        best = { id: bar.id, gap }
      }
    }
    return best?.id
  }

  function onPlotDown(e: PointerEvent): void {
    if (e.button !== 0 || !(e.currentTarget instanceof Element)) {
      return
    }
    const [startX, lane, shift, anchor] = [localX(e), laneAt(localY(e)), e.shiftKey, tm.tsOf(scale(), localX(e))]
    let moved = false
    trackDrag(
      e.currentTarget,
      e,
      move => {
        if (!(move instanceof PointerEvent) || (!moved && Math.abs(localX(move) - startX) < 3)) {
          return
        }
        moved = true
        commit(tm.normalizeRange(anchor, tm.tsOf(scale(), localX(move)), scale().start, scale().end))
      },
      () => {
        if (moved) {
          return
        }
        const [id, selId] = [lane ? nearestRequest(lane, startX) : undefined, s.selectedEventId()]
        if (id && shift && lane?.bars.some(b => b.id === selId) && selId !== id) {
          s.compareWith(id)
        } else if (id) {
          s.reveal(id)
        } else if (!tm.inRange(anchor, range())) {
          s.setRange(undefined)
        }
      },
    )
  }

  function onHandleDown(edge: Edge, e: PointerEvent): void {
    if (e.button !== 0 || !(e.currentTarget instanceof SVGRectElement)) {
      return
    }
    e.stopPropagation()
    e.currentTarget.focus()
    trackDrag(
      e.currentTarget,
      e,
      move => {
        if (!(move instanceof PointerEvent)) {
          return
        }
        const [at, cur] = [tm.tsOf(scale(), localX(move)), edges()]
        commit(
          edge === 'from' ? { from: Math.min(at, cur.to), to: cur.to } : { from: cur.from, to: Math.max(at, cur.from) },
        )
      },
      () => {},
    )
  }

  function onHandleKey(edge: Edge, e: KeyboardEvent): void {
    const cur = edges()
    const next =
      e.key === 'ArrowLeft' || e.key === 'ArrowDown'
        ? tm.stepEdge(cur, edge, -1, e.shiftKey, scale())
        : e.key === 'ArrowRight' || e.key === 'ArrowUp'
          ? tm.stepEdge(cur, edge, 1, e.shiftKey, scale())
          : e.key === 'Home'
            ? tm.edgeTo(cur, edge, 'start', scale())
            : e.key === 'End'
              ? tm.edgeTo(cur, edge, 'end', scale())
              : undefined
    if (e.key === 'Escape') {
      s.setRange(undefined)
    } else if (!next) {
      return
    }
    e.preventDefault()
    if (next) {
      commit(next)
    }
  }

  const rangeText = () => {
    const [count, r] = [num(s.eventCount()), range()]
    return r
      ? t('timeline.rangeSelected', {
          from: dur(elapsed(r.from)),
          to: dur(elapsed(r.to)),
          count,
        })
      : t('timeline.rangeAll', { duration: dur(scale().end - scale().start), count })
  }
  const legend = (mark: JSX.Element, label: string) => (
    <li class="flex items-center gap-1.5 whitespace-nowrap">
      <span class="flex items-center" aria-hidden="true">
        {mark}
      </span>
      <span>{label}</span>
    </li>
  )
  const onEsc = (e: KeyboardEvent) => {
    if (open() && e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      setPanel('timeline')
      if (e.currentTarget instanceof HTMLElement) {
        e.currentTarget.querySelector<HTMLButtonElement>('[aria-controls="bottlenecks"]')?.focus()
      }
    }
  }
  const brushRect = () => {
    const r = range()
    return r && { x: tm.xOf(scale(), r.from), w: Math.max(0, tm.xOf(scale(), r.to) - tm.xOf(scale(), r.from)) }
  }
  const fit = (text: string, room: number) => tm.fitMeasured(text, room, measureLabel)
  const moreY = () => L.firstLane + L.laneStep * subs().length + 4
  const toggleBn = () => setPanel(p => (p === 'timeline' ? 'bottlenecks' : 'timeline'))

  return (
    <section
      class="@container flex shrink-0 flex-col border-b border-border bg-background"
      classList={{ 'max-h-[48%]': open() }}
      aria-label={t('timeline.title')}
      on:keydown={onEsc}
    >
      <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-5 pt-2">
        <div class="flex min-w-0 flex-1 items-center gap-2.5">
          <h2 class="section-label m-0 text-muted-foreground">{t('timeline.title')}</h2>
          <span
            class="truncate font-mono text-[12px] text-muted-foreground"
            aria-live="polite"
            data-testid="timeline-range"
          >
            {rangeText()}
          </span>
          {range() && (
            <Btn class="rounded px-1 text-[12px] text-link hover:underline" onClick={() => s.setRange(undefined)}>
              {t('timeline.clear')}
            </Btn>
          )}
        </div>
        <ul hidden={open()} class={S.legend}>
          {legend(<span class="size-2.5 rounded-[2px] bg-kind-request" />, t('timeline.legendRequest'))}
          {legend(<span class="size-2.5 rounded-full bg-kind-user" />, t('timeline.legendPrompt'))}
          {legend(<span class="size-2.5 rounded-[2px] bg-kind-tool" />, t('timeline.legendTool'))}
          {legend(<span class="size-2.5 rounded-[2px] bg-kind-subagent" />, t('timeline.legendSubagent'))}
          {legend(
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path d="M5 1 L9.5 9 H0.5 Z" fill="var(--destructive)" />
            </svg>,
            t('timeline.legendFailed'),
          )}
          {legend(
            <span class="h-3 w-0 border-l-[1.5px] border-dashed border-foreground" />,
            t('timeline.legendCompaction'),
          )}
        </ul>
        <Btn class={S.bnBtn} aria-expanded={open()} aria-controls="bottlenecks" onClick={toggleBn}>
          <Icon name="bars" size={14} strokeWidth="2" />
          {t('bottlenecks.title')}
        </Btn>
      </div>
      <Show when={open()}>
        <Bottlenecks state={s} />
      </Show>
      <div hidden={open()} ref={host.set} class="w-full">
        <svg
          ref={svg.set}
          width={width()}
          height={height()}
          viewBox={`0 0 ${width()} ${height()}`}
          class="block select-none"
          role="group"
          aria-label={t('timeline.label')}
        >
          {brushRect() && (
            <rect
              x={brushRect()!.x}
              y="10"
              width={brushRect()!.w}
              height={bottom() - 12}
              fill="var(--kind-request)"
              fill-opacity="0.07"
            />
          )}
          <MainLane
            draw={data().main}
            scale={scale()}
            top={data().top}
            sel={s.selectedEventId()}
            cmp={props.compareId}
          />
          <For each={subs()}>
            {(draw, i) => (
              <SubLane
                draw={draw}
                index={i()}
                scale={scale()}
                sel={s.selectedEventId()}
                cmp={props.compareId}
                fit={fit}
              />
            )}
          </For>
          {extra() > 0 && (
            <text x={L.labelX} y={moreY()} class="font-sans" font-size="12" fill="var(--subtle-foreground)">
              {t('timeline.moreLanes', { count: extra() })}
            </text>
          )}
          <Show when={s.search.pattern()}>
            <SearchMarks search={s.search} scale={scale()} top={bottom()} />
          </Show>
          <TimelineAxis scale={scale()} top={axis()} />
          <rect
            x={scale().x0}
            y="0"
            width={scale().x1 - scale().x0}
            height={bottom()}
            fill="transparent"
            class="cursor-crosshair"
            data-testid="timeline-plot"
            onPointerDown={onPlotDown}
          />
          <CompactionLayer marks={compactions()} scale={scale()} bottom={bottom() - 2} right={width() - 4} />
          <For each={['from', 'to'] as const}>
            {edge => {
              const x = () => tm.xOf(scale(), edges()[edge])
              const now = () => elapsed(edges()[edge])
              return (
                <g class="brush-handle" data-idle={range() !== undefined ? 'false' : 'true'}>
                  {range() !== undefined && (
                    <line
                      x1={x()}
                      y1="10"
                      x2={x()}
                      y2={bottom() - 2}
                      stroke="var(--kind-request)"
                      stroke-width="1"
                      stroke-opacity="0.7"
                    />
                  )}
                  <rect
                    {...S.handle}
                    x={x() - 3}
                    aria-label={t(edge === 'from' ? 'timeline.rangeStart' : 'timeline.rangeEnd')}
                    aria-valuemin={0}
                    aria-valuemax={Math.round(scale().end - scale().start)}
                    aria-valuenow={Math.round(now())}
                    aria-valuetext={dur(now())}
                    data-testid={`brush-${edge}`}
                    onPointerDown={e => onHandleDown(edge, e)}
                    onKeyDown={e => onHandleKey(edge, e)}
                  />
                </g>
              )
            }}
          </For>
        </svg>
      </div>
    </section>
  )
}
