import { Fragment, type ReactNode } from 'react'
import type { Dictionary } from '@/i18n/dictionary.en.ts'
import type { SessionShape } from '@/scene/session-shape.ts'
import { SearchIcon } from '@/components/icons.tsx'
import { cx } from '@/lib/cva.ts'
import { compactTokens } from '@/scene/session-shape.ts'

type FigureCopy = Dictionary['answers']['figure']

const FIND_STEPS = [6, 19, 31]
const svg = (children: ReactNode, h = 140, fs = '10', cls = 'h-auto w-full') => (
  <svg viewBox={`0 0 320 ${h}`} className={cls} aria-hidden="true" fontFamily="var(--font-mono)" fontSize={fs}>
    {children}
  </svg>
)
const bars = (
  list: SessionShape['main'],
  x: (s: number) => number,
  h: (t: number) => number,
  base: number,
  w: number,
  rx: number,
  fill = 'var(--kind-request)',
  dim = false,
) =>
  list.map(b => {
    const bh = h(b.tokens)
    const op = dim && b.shadowed ? 0.4 : 1
    return (
      <rect key={b.step} x={x(b.step) - w / 2} y={base - bh} width={w} height={bh} rx={rx} fill={fill} opacity={op} />
    )
  })

const head = (labels: string[]) =>
  labels.map((l, i) => (
    <div key={i} className={cx('truncate border-b border-border py-1 text-subtle', i > 0 && 'text-right')}>
      {l}
    </div>
  ))

const searchBox = (query: string, right?: string) => (
  <p className="flex h-8 items-center gap-2 rounded-md border border-input bg-background px-3">
    <SearchIcon size={14} className="shrink-0 text-subtle" />
    <span className="flex-1 truncate text-foreground">{query}</span>
    {right ? <span className="text-[11px] text-muted-foreground">{right}</span> : null}
  </p>
)

function SawFigure({ f }: { f: FigureCopy }): ReactNode {
  const rows = [
    ['hatched', f.system, f.unavailable, 'italic', false],
    ['bg-kind-tool', f.tools, f.toolCount, '', false],
    ['bg-kind-request', f.messages, f.eventCount, '', false],
    ['border border-dashed border-subtle', f.removed, f.hiddenCount, '', true],
  ] as const
  return (
    <div className="font-mono text-[12px]" aria-hidden="true">
      <div className="mb-4 grid h-3 grid-cols-3 gap-1 overflow-hidden rounded-[3px]">
        <div className="hatched rounded-[2px]" />
        <div className="rounded-[2px] bg-kind-tool" />
        <div className="rounded-[2px] bg-kind-request" />
      </div>
      <ul className="space-y-2">
        {rows.map(([mark, label, value, cls, struck]) => (
          <li key={label} className="flex items-center gap-2.5">
            <span className={cx('size-2.5 shrink-0 rounded-[2px]', mark)} />
            <span className={cx('flex-1', struck ? 'text-muted-foreground line-through' : 'text-foreground')}>
              {label}
            </span>
            <span className={cx('text-muted-foreground', cls)}>{value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SearchFigure({ f }: { f: FigureCopy }): ReactNode {
  const hl = 'rounded-[2px] bg-[color-mix(in_srgb,var(--kind-user)_30%,transparent)] text-foreground'
  const liCls = '-mx-1.5 flex items-center gap-2.5 rounded-[4px] px-1.5 py-1'
  const badge = 'shrink-0 rounded-[3px] border border-input bg-background px-1.5 text-muted-foreground'
  return (
    <div className="font-mono text-[11px]" aria-hidden="true">
      {searchBox(f.searchQuery)}
      <ul className="mt-3 space-y-1">
        {f.searchHits.map((hit, i) => (
          <li key={hit} className={cx(liCls, i === 0 && 'bg-background')}>
            <span className="min-w-0 flex-1 truncate text-foreground">
              {hit.split(f.searchQuery).map((p, j) => (
                <Fragment key={j}>
                  {j > 0 ? <mark className={hl}>{f.searchQuery}</mark> : null}
                  {p}
                </Fragment>
              ))}
            </span>
            {i === 0 ? <span className={badge}>{f.openEvent}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function FindFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const x = (s: number) => 10 + s * 8.4
  const dots = FIND_STEPS.map(s => (
    <rect key={s} x={x(s) - 3} y="49" width="6" height="6" rx="1" fill="var(--kind-user)" />
  ))
  return (
    <div className="font-mono text-[12px]" aria-hidden="true">
      {searchBox(f.searchQuery, f.findProgress)}
      {svg(
        <>
          <line x1="0" x2="320" y1="42.5" y2="42.5" stroke="var(--input)" />
          {bars(shape.main, x, tok => (tok / shape.maxTokens) * 34, 42, 4.8, 0.8, 'var(--kind-request)', true)}
          {dots}
        </>,
        66,
        '10',
        'mt-2 h-auto w-full',
      )}
    </div>
  )
}

function CompactionFigure({ shape }: { shape: SessionShape }): ReactNode {
  const x = (s: number) => 8 + (s - 12) * 15.5
  const rx = x(shape.compaction.step)
  const slice = shape.main.filter(b => b.step >= 12 && b.step <= 31)
  const label = `${compactTokens(shape.compaction.before)} → ${compactTokens(shape.compaction.after)}`
  return svg(
    <>
      <line x1="0" x2="320" y1="130.5" y2="130.5" stroke="var(--input)" />
      {bars(slice, x, tok => (tok / shape.compaction.before) * 100, 130, 9, 1, 'var(--kind-request)', true)}
      <line x1={rx} x2={rx} y1="14" y2="130" stroke="var(--muted-foreground)" strokeDasharray="3 3" />
      <rect x={rx + 6} y="6" width="78" height="18" rx="3" fill="var(--background)" stroke="var(--input)" />
      <text x={rx + 45} y="18.5" textAnchor="middle" fill="var(--foreground)">
        {label}
      </text>
    </>,
    140,
    '10.5',
  )
}

function TokensFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const x = (s: number) => 10 + s * 8.6
  const cx0 = x(shape.compaction.step)
  const selFill = 'color-mix(in srgb, var(--kind-request) 10%, transparent)'
  const selStroke = 'color-mix(in srgb, var(--kind-request) 55%, transparent)'
  const errTri = { d: 'M4.5 0.5 L8.8 8.5 H0.2 Z', stroke: 'var(--destructive)', fill: 'none', strokeWidth: '1.2' }
  return svg(
    <>
      <rect x={x(24) - 5} y="4" width={x(30) - x(24) + 10} height="112" rx="3" fill={selFill} stroke={selStroke} />
      <line x1="0" x2="320" y1="104.5" y2="104.5" stroke="var(--input)" />
      {bars(shape.main, x, tok => (tok / shape.maxTokens) * 92, 104, 6, 1)}
      <line x1={cx0} x2={cx0} y1="6" y2="104" stroke="var(--muted-foreground)" strokeDasharray="3 3" />
      {shape.prompts.map(s => (
        <rect key={s} x={x(s) - 3} y="111" width="6" height="6" rx="1" fill="var(--kind-user)" />
      ))}
      <g transform={`translate(${x(16) - 6} 108)`} stroke="var(--destructive)" fill="none" strokeWidth="1.4">
        <path d="M6 1 L11.5 11 H0.5 Z" strokeLinejoin="round" />
        <path d="M6 5 V7.3 M6 9 V9.1" strokeLinecap="round" />
      </g>
      <g fill="var(--subtle-foreground)">
        <rect x="8" y="128" width="6" height="6" rx="1" fill="var(--kind-user)" />
        <text x="18" y="134">
          {f.prompt}
        </text>
        <path transform="translate(108 126)" strokeLinejoin="round" {...errTri} />
        <text x="122" y="134">
          {f.failed}
        </text>
      </g>
    </>,
  )
}

function BottlenecksFigure({ f }: { f: FigureCopy }): ReactNode {
  const first = f.toolRows[0]?.tool
  const cls = 'grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-1.5 font-mono text-[11px]'
  return (
    <div className={cls} aria-hidden="true">
      <p className="col-span-4 text-muted-foreground">{f.toolCalls}</p>
      {head(['', f.calls, f.failedCalls, f.totalTime])}
      {f.toolRows.flatMap(r =>
        [r.tool, r.calls, r.failed, r.time].map((cell, col) => {
          const c = cx(
            'truncate py-1',
            col > 0 && 'text-right text-muted-foreground',
            col === 0 && r.tool === first && 'rounded-[3px] bg-accent text-foreground',
            col === 2 && r.failed !== '0' && 'text-destructive',
          )
          return (
            <div key={`${r.tool}:${col}`} className={c}>
              {cell}
            </div>
          )
        }),
      )}
    </div>
  )
}

function CompareFigure({ f }: { f: FigureCopy }): ReactNode {
  const cls = 'grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-1.5 font-mono text-[11px]'
  return (
    <div className={cls} aria-hidden="true">
      {head([f.metric, 'A→B', f.change])}
      {f.compareRows.flatMap(r =>
        [r.metric, `${r.a}→${r.b}`, r.change].map((cell, col) => {
          const c = cx('min-w-0 py-1', col > 0 && 'truncate text-right', col === 1 && 'text-muted-foreground')
          return (
            <div key={`${r.metric}:${col}`} className={c}>
              {cell}
            </div>
          )
        }),
      )}
    </div>
  )
}

function LanesFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const x = (s: number) => 74 + s * 6.8
  const rows = [
    { label: f.main, base: 40, list: shape.main, color: 'var(--kind-request)', scale: 34, spawn: -1 },
    ...shape.lanes.map((l, i) => ({
      label: `${f.subagent} ${i + 1}`,
      base: 84 + i * 42,
      list: l.bars,
      color: 'var(--kind-subagent)',
      scale: 80,
      spawn: l.spawnStep,
    })),
  ]
  return svg(
    rows.map(r => {
      const d = r.spawn >= 0 ? `M${x(r.spawn)} 44 V${r.base - 12} H${x(r.list[0]!.step) - 4}` : undefined
      return (
        <g key={r.label}>
          <text x="0" y={r.base - 2} fill="var(--muted-foreground)">
            {r.label}
          </text>
          <line x1="70" x2="320" y1={r.base + 0.5} y2={r.base + 0.5} stroke="var(--border)" />
          {d ? <path d={d} fill="none" stroke="var(--lane-link)" strokeDasharray="2 2.5" /> : null}
          {bars(r.list, x, tok => Math.min((tok / shape.maxTokens) * r.scale, 32), r.base, 4.8, 0.8, r.color)}
        </g>
      )
    }),
  )
}

/** Renders the card figure for capability `id`. `saw` uses equal-width slots (never estimated per-slot token splits). */
export function AnswerFigure({ id, shape, t }: { id: string; shape: SessionShape; t: Dictionary }): ReactNode {
  const f = t.answers.figure
  switch (id) {
    case 'saw':
      return <SawFigure f={f} />
    case 'search':
      return <SearchFigure f={f} />
    case 'find':
      return <FindFigure f={f} shape={shape} />
    case 'compaction':
      return <CompactionFigure shape={shape} />
    case 'tokens':
      return <TokensFigure f={f} shape={shape} />
    case 'bottlenecks':
      return <BottlenecksFigure f={f} />
    case 'compare':
      return <CompareFigure f={f} />
    case 'lanes':
      return <LanesFigure f={f} shape={shape} />
    default:
      return null
  }
}
