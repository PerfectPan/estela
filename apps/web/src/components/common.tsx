import type { JSX } from 'solid-js'
import { createMemo, For } from 'solid-js'
import { translate as t } from '@/i18n/locale.ts'
import { escapeBidi, isUnknownFormatGeneration, REPORT_ISSUE_URL } from '@/lib/event-text.ts'
import { cx } from '@/lib/format.ts'
import type { RowKind } from '@/workspace/model/ledger-model.ts'

// prettier-ignore
const AGENTS: Record<string, readonly [string, string]> = {
  agy: ['Antigravity CLI', 'A'], auggie: ['Auggie CLI', 'AU'], 'claude-code': ['Claude Code', 'C'],
  cline: ['Cline CLI', 'CL'], codex: ['Codex', 'X'], copilot: ['GitHub Copilot CLI', 'CP'],
  dim: ['DimCode', 'DM'], dsh: ['DeepSeek Harness', 'D'], goose: ['Goose', 'GO'],
  grok: ['Grok Build', 'G'], 'gemini-cli': ['Gemini CLI', 'GM'], kilo: ['Kilo CLI', 'KL'],
  kimi: ['Kimi Code', 'K'], opencode: ['OpenCode', 'O'], pi: ['Pi', 'P'],
  qoder: ['Qoder CLI', 'Q'], 'qwen-code': ['Qwen Code', 'QW'], zcode: ['ZCode', 'Z'],
}
export const agentName = (id: string): string => AGENTS[id]?.[0] ?? id

type Shape =
  | { readonly t: 'p'; readonly d: string }
  | { readonly t: 'c'; readonly x: number; readonly y: number; readonly r: number }
  | {
      readonly t: 'r'
      readonly x: number
      readonly y: number
      readonly w: number
      readonly h: number
      readonly rx: number
    }
const p = (d: string): Shape => ({ t: 'p', d })
const c = (x: number, y: number, r: number): Shape => ({ t: 'c', x, y, r })
// prettier-ignore
const ICONS = {
  chevronRight: [p('M9 6 L15 12 L9 18')], chevronDown: [p('M6 9 L12 15 L18 9')],
  warning: [p('M12 4 L21 19 H3 Z'), p('M12 10 V13.5'), p('M12 16.3 V16.4')],
  eye: [p('M2.5 12 C5 7 8.5 5 12 5 C15.5 5 19 7 21.5 12 C19 17 15.5 19 12 19 C8.5 19 5 17 2.5 12 Z'), c(12, 12, 2.8)],
  check: [p('M5 12.5 L10 17 L19 7')], export: [p('M12 4 V15'), p('M7.5 8.5 L12 4 L16.5 8.5'), p('M5 14 V19 H19 V14')],
  close: [p('M7 7 L17 17 M17 7 L7 17')], hooks: [p('M5 9 H19 M5 15 H19')],
  compact: [p('M4 7 H20 M4 17 H20'), p('M9 10.5 L12 13.5 L15 10.5')], arrowRight: [p('M5 12 H19 M13 6 L19 12 L13 18')],
  search: [c(11, 11, 6.5), p('M16 16 L20.5 20.5')], system: [{ t: 'r', x: 3.5, y: 4.5, w: 17, h: 12, rx: 2 }, p('M9 20 H15 M12 16.5 V20')],
  sun: [c(12, 12, 4), p('M12 3 V5 M12 19 V21 M3 12 H5 M19 12 H21 M5.6 5.6 L7 7 M17 17 L18.4 18.4 M5.6 18.4 L7 17 M17 7 L18.4 5.6')],
  moon: [p('M20 14.5 A8 8 0 1 1 9.5 4 A6.5 6.5 0 0 0 20 14.5 Z')], terminal: [p('M5 8 L9 12 L5 16 M11 16 H19')],
  subagent: [c(6, 6, 2.2), c(6, 18, 2.2), c(18, 9, 2.2), p('M6 8.2 V15.8 M6 13 C6 10 18 13 18 11.2')], bars: [p('M3 5 H21 M3 12 H16 M3 19 H11')],
} satisfies Record<string, readonly Shape[]>
export type IconName = keyof typeof ICONS

// prettier-ignore
const MARK: Record<RowKind, string> = {
  user: 'bg-kind-user', request: 'bg-kind-request', tool: 'bg-kind-tool', reasoning: 'bg-kind-reasoning',
  subagent: 'bg-kind-subagent', reply: 'border border-subtle', system: 'bg-subtle', hook: 'bg-subtle',
  compaction: 'border border-foreground', unknown: 'border border-subtle border-dashed',
}
const TONE = { default: 'text-foreground', muted: 'text-muted-foreground', failed: 'text-destructive' } as const
const SVG = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
} as const
const S = {
  mark: 'flex size-[22px] shrink-0 items-center justify-center rounded-md border border-input font-mono text-[11px] font-medium',
  lostC: 'flex shrink-0 items-center gap-3 border-b border-border bg-secondary px-5 py-2 text-[13px]',
  reload: 'rounded-md border border-input px-2.5 py-1 text-[12.5px] text-foreground hover:bg-accent',
  val: 'm-0 flex items-center gap-1.5 font-mono text-[15px] font-medium whitespace-nowrap',
  valC: 'm-0 flex items-center gap-1 font-mono text-[12.5px] font-medium whitespace-nowrap tabular-nums',
  lbl: 'text-[11.5px] whitespace-nowrap text-subtle',
} as const

export function Icon(props: { name: IconName; size?: number; class?: string; strokeWidth?: string }) {
  const sz = () => props.size ?? 14
  return (
    <svg width={sz()} height={sz()} class={props.class} {...SVG} stroke-width={props.strokeWidth ?? '1.8'}>
      <For each={ICONS[props.name]}>
        {s =>
          s.t === 'p' ? (
            <path d={s.d} />
          ) : s.t === 'c' ? (
            <circle cx={s.x} cy={s.y} r={s.r} />
          ) : (
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} />
          )
        }
      </For>
    </svg>
  )
}

export function AgentMark(props: { id: string }) {
  const style = () => ({ color: `var(--agent-${props.id}, var(--muted-foreground))` })
  return (
    <span class={S.mark} style={style()} aria-hidden="true">
      {AGENTS[props.id]?.[1] ?? props.id.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** A `<button type="button">`: no button in the app submits a form. */
export function Btn(props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type="button" />
}

/** Reloads the page: offered wherever the server connection or the session log cannot be read. */
export const Reload = () => (
  <Btn class={S.reload} onClick={() => location.reload()}>
    {t('common.reload')}
  </Btn>
)

export function ConnectionLost(props: { compact?: boolean }) {
  const cls = () => (props.compact ? S.lostC : 'flex flex-col items-start gap-3 text-[13px]')
  return (
    <div class={cls()} role="alert" data-testid="connection-lost">
      <span class="text-foreground">{t('common.connectionLost')}</span>
      <Reload />
    </div>
  )
}

export function UnknownFormatHint(props: { reason: string }) {
  return (
    <>
      {isUnknownFormatGeneration(props.reason) && (
        <p class="m-0 text-[12px] leading-[1.5] text-muted-foreground" data-testid="unknown-format-hint">
          {t('common.unknownFormatHint')}{' '}
          <a href={REPORT_ISSUE_URL} target="_blank" rel="noopener noreferrer" class="text-link hover:underline">
            {t('common.reportIssue')}
          </a>
        </p>
      )}
    </>
  )
}

export function Metric(props: {
  value: string
  label: string
  tone?: keyof typeof TONE
  term?: boolean
  compact?: boolean
  title?: string
  testId?: string
}) {
  const tone = () => props.tone ?? 'default'
  const cls = () => cx(props.compact ? S.valC : S.val, TONE[tone()])
  const body = () => (
    <>
      {tone() === 'failed' && <Icon name="warning" />}
      {props.value}
    </>
  )
  const wrap = () =>
    props.term
      ? props.compact
        ? 'flex flex-row-reverse items-baseline gap-1.5 whitespace-nowrap'
        : 'flex flex-col-reverse gap-[3px]'
      : 'flex flex-col gap-[3px]'
  return (
    <div class={wrap()} title={props.title} data-testid={props.testId}>
      {props.term ? (
        <>
          <dt class={S.lbl}>{props.label}</dt>
          <dd class={cls()}>{body()}</dd>
        </>
      ) : (
        <>
          <span class={cls()}>{body()}</span>
          <span class={S.lbl}>{props.label}</span>
        </>
      )}
    </div>
  )
}

export function KindSquare(props: { kind: RowKind; size?: 'row' | 'title'; class?: string }) {
  const cls = () =>
    cx(
      'box-border shrink-0 rounded-[2px]',
      props.size === 'title' ? 'size-[9px]' : 'size-[7px]',
      MARK[props.kind],
      props.class,
    )
  return <span class={cls()} aria-hidden="true" />
}

export function KindMark(props: { kind: RowKind }) {
  return (
    <span class="flex w-[86px] shrink-0 items-center gap-[7px]">
      <KindSquare kind={props.kind} />
      <span class="kind-label truncate text-muted-foreground">{t(`common.kinds.${props.kind}`)}</span>
    </span>
  )
}

/** Why: one mark per text keeps even a single-letter search in a large output bounded. */
export function HighlightedText(props: { text: string; pattern?: RegExp; fieldStart?: number }) {
  const match = createMemo(() => {
    const start = props.fieldStart ?? 0
    const found = props.pattern?.exec(props.text.slice(start))
    return found && { index: start + found.index, text: found[0] }
  })
  return (
    <>
      {(() => {
        const f = match()
        if (!f) {
          return escapeBidi(props.text)
        }
        return (
          <>
            {escapeBidi(props.text.slice(0, f.index))}
            <mark class="rounded-sm bg-foreground text-background">{escapeBidi(f.text)}</mark>
            {escapeBidi(props.text.slice(f.index + f.text.length))}
          </>
        )
      })()}
    </>
  )
}
