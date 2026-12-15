import { createMemo, createSignal, For } from 'solid-js'
import { dur } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import { escapeBidi } from '@/lib/event-text.ts'
import { formatTokens } from '@/lib/format.ts'
import * as tm from '../model/timeline-model.ts'
import type { WorkspaceState } from '../model/workspace-state.ts'

const L = tm.LAYOUT
const [MAIN_GAP, SUB_GAP] = [3.5, 5]
const LABEL_FONT = '10.5px "JetBrains Mono", "SF Mono", Menlo, Consolas, "PingFang SC", monospace'
const SANS = { class: 'font-sans', 'font-size': '12', fill: 'var(--muted-foreground)' } as const
const MONO = { class: 'font-mono', 'font-size': '10', fill: 'var(--subtle-foreground)' } as const
const BOX_TXT = {
  y: '17',
  class: 'font-mono',
  'font-size': '10.5',
  fill: 'var(--foreground)',
  style: { 'white-space': 'pre' },
} as const
const mainBarH = (tokens: number, top: number) => (top > 0 ? Math.max(1, (tokens / top) * L.barMax) : 0)
const subBarW = (bar: tm.Bar) => Math.min(7, 3 + bar.count)

const ringEntries = (
  bars: readonly tm.Bar[],
  draw: tm.LaneDraw,
  sc: tm.TimeScale,
  gap: number,
  selId?: string,
  cmpId?: string,
) => {
  const cmp = cmpId === selId ? undefined : tm.barHolding(bars, draw.bars, cmpId, sc, gap)
  const sel = tm.barHolding(bars, draw.bars, selId, sc, gap)
  return [...(cmp ? [{ cmp: true, bar: cmp }] : []), ...(sel ? [{ cmp: false, bar: sel }] : [])]
}

const ringProps = (cmp: boolean) => ({
  fill: 'none',
  stroke: cmp ? 'var(--muted-foreground)' : 'var(--foreground)',
  'stroke-width': cmp ? '1.25' : '1.5',
  'stroke-dasharray': cmp ? '2 2' : undefined,
  'data-testid': cmp ? 'compare-ring' : undefined,
})

const failedMarks = (marks: tm.Mark[], sc: tm.TimeScale, y: number, sz = 9) => {
  const d = (ts: number) => `M${tm.xOf(sc, ts)} ${y} l${sz / 2} ${(sz / 2) * 1.55} h${-sz} z`
  return <For each={marks}>{m => <path d={d(m.ts)} fill="var(--destructive)" data-marker="failed-tool" />}</For>
}

export function MainLane(p: { draw: tm.LaneDraw; scale: tm.TimeScale; top: number; sel?: string; cmp?: string }) {
  const bars = createMemo(() => tm.bucketBars(p.draw.bars, p.scale, MAIN_GAP))
  const tools = createMemo(() => tm.bucketBars(p.draw.tools, p.scale, 4))
  const grid = createMemo(() => tm.tokenGrid(p.top))
  const rings = createMemo(() => ringEntries(bars(), p.draw, p.scale, MAIN_GAP, p.sel, p.cmp))
  const x = (ts: number) => tm.xOf(p.scale, ts)
  const rH = (b: { tokens?: number }) => (b.tokens !== undefined && p.top > 0 ? mainBarH(b.tokens, p.top) : 10)
  const reqProps = (bar: tm.Bar) => {
    const h = bar.tokens !== undefined && p.top > 0 ? mainBarH(bar.tokens, p.top) : undefined
    return h !== undefined
      ? { y: L.baseline - h, height: h, fill: 'var(--kind-request)', 'data-marker': 'request' }
      : {
          y: L.baseline - 10,
          height: 10,
          fill: 'none',
          stroke: 'var(--kind-request)',
          'stroke-width': '1',
          'data-hollow': 'true',
        }
  }
  return (
    <g>
      <text x={L.labelX} y="44" {...SANS}>
        {t('timeline.mainAgent')}
      </text>
      <text x={L.labelX} y="60" {...MONO}>
        {t('timeline.contextTokens')}
      </text>
      <For each={grid()}>
        {v => {
          const y = () => L.baseline - mainBarH(v, p.top)
          return (
            <>
              <line x1={p.scale.x0} y1={y()} x2={p.scale.x1} y2={y()} stroke="var(--border)" stroke-dasharray="2 4" />
              <text x={p.scale.x0 - 8} y={y() + 3} text-anchor="end" {...MONO} font-size="9.5">
                {formatTokens(v)}
              </text>
            </>
          )
        }}
      </For>
      <line x1={p.scale.x0} y1={L.baseline} x2={p.scale.x1} y2={L.baseline} stroke="var(--input)" />
      <For each={bars()}>{b => <rect x={b.x - 1.5} width="3" rx="1" {...reqProps(b)} />}</For>
      <For each={tools()}>
        {b => (
          <rect x={b.x - 1.5} y={L.toolY} width={Math.min(6, 2 + b.count)} height="4" rx="1" fill="var(--kind-tool)" />
        )}
      </For>
      <For each={p.draw.prompts}>
        {m => <circle cx={x(m.ts)} cy={L.promptY} r="4" fill="var(--kind-user)" data-marker="prompt" />}
      </For>
      {failedMarks(p.draw.failed, p.scale, L.failedY)}
      <For each={rings()}>
        {({ cmp, bar }) => (
          <rect
            x={bar.x - 4}
            y={L.baseline - rH(bar) - 2.5}
            width={8}
            height={rH(bar) + 5.5}
            rx={2}
            {...ringProps(cmp)}
          />
        )}
      </For>
    </g>
  )
}

export function SubLane(p: {
  draw: tm.LaneDraw
  index: number
  scale: tm.TimeScale
  fit: (s: string, w: number) => string
  sel?: string
  cmp?: string
}) {
  const y = () => L.firstLane + L.laneStep * p.index
  const bars = createMemo(() => tm.bucketBars(p.draw.bars, p.scale, SUB_GAP))
  const rings = createMemo(() => ringEntries(bars(), p.draw, p.scale, SUB_GAP, p.sel, p.cmp))
  const unavail = () => p.draw.lane.status === 'unavailable'
  const title = () => {
    const name = escapeBidi(p.draw.lane.title ?? p.draw.lane.id)
    return unavail() ? t('timeline.laneUnavailable', { title: name }) : name
  }
  const span = () => {
    const { from, to } = p.draw
    if (from === undefined || to === undefined) {
      return undefined
    }
    const x0 = tm.xOf(p.scale, from)
    return { x: x0, w: Math.max(4, tm.xOf(p.scale, to) - x0) }
  }
  const spawnPath = () => `M${tm.xOf(p.scale, p.draw.spawn!.ts)} 82 V${y() - 7}`
  return (
    <g data-lane={p.draw.lane.id}>
      <text x={L.labelX} y={y() + 4} {...SANS}>
        <title>{unavail() ? `${title()}\n${t('timeline.laneUnavailableNote')}` : title()}</title>
        {p.fit(title(), p.scale.x0 - L.labelX - 12)}
      </text>
      <line x1={p.scale.x0} y1={y()} x2={p.scale.x1} y2={y()} stroke="var(--border)" />
      {span() && (
        <rect
          x={span()!.x}
          y={y() - 7}
          width={span()!.w}
          height="14"
          rx="3"
          fill="var(--kind-subagent)"
          fill-opacity="0.22"
        />
      )}
      <For each={bars()}>
        {b => (
          <rect
            x={b.x}
            y={y() - 4}
            width={subBarW(b)}
            height="8"
            rx="2"
            fill="var(--kind-subagent)"
            data-marker="subagent-request"
          />
        )}
      </For>
      <For each={rings()}>
        {({ cmp, bar }) => (
          <rect x={bar.x - 2.5} y={y() - 6.5} width={subBarW(bar) + 5} height={13} rx={3} {...ringProps(cmp)} />
        )}
      </For>
      {p.draw.spawn && <path d={spawnPath()} stroke="var(--kind-subagent)" stroke-width="1" stroke-dasharray="2 3" />}
      {failedMarks(p.draw.failed, p.scale, y() - 13, 7)}
    </g>
  )
}

export function SearchMarks(p: { search: WorkspaceState['search']; scale: tm.TimeScale; top: number }) {
  const ticks = createMemo(() => {
    const cols = new Set<number>()
    for (const { event } of p.search.matches()) {
      if (event.ts > 0) {
        cols.add(Math.round(tm.xOf(p.scale, event.ts)))
      }
    }
    return Array.from(cols, x => `M${x} -3v6`).join('')
  })
  const cur = () => {
    const hit = p.search.current()
    return hit && hit.event.ts > 0 ? hit.event : undefined
  }
  const cx = () => tm.xOf(p.scale, cur()!.ts)
  return (
    <g transform={`translate(0 ${p.top + 8})`} pointer-events="none" aria-hidden="true">
      <text x={L.labelX} y="4" {...SANS}>
        {t('find.matches')}
      </text>
      <path d={ticks()} stroke="var(--muted-foreground)" stroke-width="1.5" data-marker="search" />
      {cur() && (
        <circle
          cx={cx()}
          cy="0"
          r="4"
          fill="var(--kind-request)"
          stroke="var(--background)"
          stroke-width="1.5"
          data-marker="search-current"
        />
      )}
    </g>
  )
}

export function TimelineAxis(p: { scale: tm.TimeScale; top: number }) {
  const ticks = createMemo(() => tm.axisTicks(p.scale, Math.max(2, Math.floor((p.scale.x1 - p.scale.x0) / 96))))
  const zero = (step: number) => dur(step >= 60_000 ? 60_000 : 1000).replace(/\d+/, '0')
  return (
    <For each={ticks()}>
      {at => {
        const x = () => tm.xOf(p.scale, p.scale.start + at)
        const lbl = () => (at === 0 ? zero(ticks()[1] ?? 1000) : dur(at))
        return (
          <>
            <line x1={x()} y1={p.top} x2={x()} y2={p.top + 4} stroke="var(--input)" />
            <text x={x()} y={p.top + 16} text-anchor="middle" {...MONO}>
              {lbl()}
            </text>
          </>
        )
      }}
    </For>
  )
}

const boxEl = (box: tm.LabelBox, label: string, more = 0, raised = false) => (
  <g pointer-events="none" data-testid="compaction-box">
    <rect
      x={box.x}
      y="4"
      width={box.width}
      height="18"
      rx="4"
      fill="var(--muted)"
      stroke={raised ? 'var(--foreground)' : 'var(--input)'}
    />
    <text x={box.x + tm.COMPACTION_PAD} {...BOX_TXT}>
      {label}
      {more > 0 && <tspan fill="var(--subtle-foreground)">{tm.moreCompactionsText(more)}</tspan>}
    </text>
  </g>
)

export function CompactionLayer(p: { marks: tm.CompactionMark[]; scale: tm.TimeScale; bottom: number; right: number }) {
  const items = createMemo(() =>
    p.marks.map(mark => {
      const nums =
        mark.preTokens !== undefined && mark.postTokens !== undefined
          ? `  ${formatTokens(mark.preTokens)} → ${formatTokens(mark.postTokens)}`
          : ''
      const label = `${t('timeline.compacted')}${nums}`
      return {
        mark,
        label,
        x: tm.xOf(p.scale, mark.ts),
        width: tm.measureText(label, LABEL_FONT, 6.3) + tm.COMPACTION_PAD * 2,
      }
    }),
  )
  const slots = createMemo(() => {
    const base = items()
    let layout = tm.layoutLabels(base, p.right)
    for (let pass = 0; pass < 3; pass++) {
      const next = tm.layoutLabels(
        base.map((item, i) => {
          const prev = layout[i]!
          const extra =
            prev.kind === 'boxed' && prev.more > 0
              ? tm.measureText(tm.moreCompactionsText(prev.more), LABEL_FONT, 6.3)
              : 0
          return { x: item.x, width: item.width + extra }
        }),
        p.right,
      )
      const same = next.every((s, i) => {
        const prev = layout[i]!
        return s.kind === prev.kind && (s.kind !== 'boxed' || (prev.kind === 'boxed' && s.more === prev.more))
      })
      layout = next
      if (same) {
        break
      }
    }
    return layout
  })
  const [active, setActive] = createSignal<number>()
  const [focusIdx, setFocusIdx] = createSignal(0)
  const targets: SVGRectElement[] = []
  const spoken = (item: { label: string; mark: tm.CompactionMark }) =>
    t('timeline.compactionAt', { label: item.label, time: dur(item.mark.ts - p.scale.start) })
  const raised = () => {
    const i = active()
    const [item, slot] = i === undefined ? [undefined, undefined] : [items()[i], slots()[i]]
    return (
      item && boxEl(slot?.kind === 'boxed' ? slot.box : tm.placeLabel(item.x, item.width, p.right), item.label, 0, true)
    )
  }
  const RULE = {
    y1: '8',
    stroke: 'var(--foreground)',
    'stroke-width': '1.2',
    'stroke-dasharray': '4 3',
    'pointer-events': 'none',
  } as const
  return (
    <g>
      <For each={items()}>{x => <line x1={x.x} x2={x.x} y2={p.bottom} {...RULE} />}</For>
      <For each={items()}>
        {(item, i) => (
          <>
            {(() => {
              const s = slots()[i()]
              return s?.kind === 'boxed' && boxEl(s.box, item.label, s.more)
            })()}
          </>
        )}
      </For>
      <g role="group" aria-label={t('timeline.compactionsLabel')}>
        <For each={items()}>
          {(item, i) => (
            <rect
              ref={el => (targets[i()] = el)}
              {...tm.ruleTarget(item.x)}
              fill="transparent"
              class="cursor-default outline-none focus-visible:stroke-foreground"
              tabindex={i() === Math.min(focusIdx(), items().length - 1) ? 0 : -1}
              role="img"
              aria-label={spoken(item)}
              data-marker="compaction"
              data-label={item.label}
              data-boxed={slots()[i()]?.kind === 'boxed' ? 'true' : 'false'}
              onPointerEnter={() => setActive(i())}
              onPointerLeave={() => setActive(undefined)}
              onFocus={() => (setActive(i()), setFocusIdx(i()))}
              onBlur={() => setActive(undefined)}
              onKeyDown={e => {
                const next = tm.rovingIndex(i(), e.key, items().length)
                if (next !== undefined) {
                  e.preventDefault()
                  setFocusIdx(next)
                  targets[next]?.focus()
                }
              }}
            >
              <title>{spoken(item)}</title>
            </rect>
          )}
        </For>
      </g>
      {raised()}
    </g>
  )
}
