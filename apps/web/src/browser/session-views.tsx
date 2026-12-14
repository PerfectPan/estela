import type { AgentListEntry, SessionContentHit, SessionListRow } from '@rivus/estela-core'
import type { JSX } from 'solid-js'
import { createMemo, For } from 'solid-js'
import { Btn, AgentMark, Icon, Metric, UnknownFormatHint } from '@/components/common.tsx'
import { dash, dur, num, numOpt, tps } from '@/i18n/locale-format.ts'
import { locale, plural, translate as t } from '@/i18n/locale.ts'
import { costBasisText, listCostText } from '@/lib/cost-text.ts'
import { escapeBidi } from '@/lib/event-text.ts'
import * as fmt from '@/lib/format.ts'

const HEAD = [
  ['w-[60px]', 'browser.turns'],
  ['w-[70px]', 'browser.requests'],
  ['w-[76px]', 'browser.tokens'],
  ['w-[70px]', 'browser.duration'],
  ['w-[70px]', 'browser.active'],
] as const
const [SHAPE_W, SHAPE_H, SHAPE_BASE, SHAPE_MAX, SHAPE_BAR] = [296, 46, 30, 24, 2]
const optId = (id: string) => `session-${id}`
const S = {
  head: 'flex h-[34px] shrink-0 items-center gap-3.5 border-b border-border px-[18px] text-[11.5px] text-subtle',
  list: 'min-h-0 flex-1 overflow-y-auto outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]',
  row: 'session-row flex h-[52px] cursor-default items-center gap-3.5 border-b border-border px-[18px]',
  sel: 'bg-selection shadow-[inset_0_0_0_1px_var(--selection-ring)]',
  cell: 'shrink-0 text-right font-mono text-[12px] text-muted-foreground',
  title: 'm-0 text-[19px] font-semibold leading-[1.3] tracking-[-0.01em] [overflow-wrap:anywhere]',
  errBox: 'flex flex-col gap-1.5 rounded-lg border border-border bg-background p-3 text-[12.5px]',
  open: 'flex h-10 shrink-0 items-center justify-center gap-2 rounded-[9px] bg-foreground text-[14px] font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40',
  body: 'm-0 text-[13.5px] leading-[1.55] text-foreground [overflow-wrap:anywhere]',
} as const

const contentMatch = (hit: SessionContentHit) => (
  <bdi>
    {escapeBidi(hit.before)}
    <mark class="rounded-sm bg-foreground px-0.5 text-background">{escapeBidi(hit.match)}</mark>
    {escapeBidi(hit.after)}
  </bdi>
)

function errorTitle(row: SessionListRow): string | undefined {
  if (row.state !== 'failed') {
    return undefined
  }
  const where = row.error.file ? `${row.error.file}${row.error.line !== undefined ? `:${row.error.line}` : ''}` : ''
  return [where, row.error.reason].filter(Boolean).join('\n')
}

export function SessionList(props: {
  agents: AgentListEntry[]
  rows: SessionListRow[]
  hits: ReadonlyMap<string, SessionContentHit>
  now: number
  selected?: string
  empty: string
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent>
  ref?: (el: HTMLDivElement) => void
}) {
  const names = createMemo(() => new Map(props.agents.map(a => [a.id, a.displayName])))
  const grouped = createMemo(() => {
    const keys: string[] = []
    const byKey = new Map<string, { bucket: fmt.DayBucket; rows: SessionListRow[] }>()
    for (const row of props.rows) {
      const bucket = fmt.dayBucket(row.lastActiveAt, props.now)
      const key = fmt.bucketKey(bucket)
      let g = byKey.get(key)
      if (!g) {
        keys.push(key)
        byKey.set(key, (g = { bucket, rows: [] }))
      }
      g.rows.push(row)
    }
    return { keys, byKey }
  })
  const dayKeys = createMemo(() => grouped().keys, undefined, {
    equals: (a, b) => a.length === b.length && a.every((k, i) => k === b[i]),
  })
  const heading = (b: fmt.DayBucket) =>
    b.kind === 'day'
      ? fmt.formatDayHeading(b.day, locale(), props.now)
      : b.kind === 'today'
        ? fmt.relativeDay(0, locale())
        : b.kind === 'yesterday'
          ? fmt.relativeDay(-1, locale())
          : t('browser.earlierThisWeek')

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class={S.head} aria-hidden="true">
        <span class="w-[22px] shrink-0" />
        <span class="min-w-0 flex-1">{t('browser.session')}</span>
        <span class="w-16 shrink-0" />
        <For each={HEAD}>{([cls, k]) => <span class={`${cls} shrink-0 text-right`}>{t(k)}</span>}</For>
      </div>
      <div
        ref={props.ref}
        class={S.list}
        role="listbox"
        tabIndex={0}
        aria-label={t('browser.title')}
        aria-activedescendant={props.selected ? optId(props.selected) : undefined}
        onKeyDown={props.onKeyDown}
      >
        {props.rows.length === 0 ? (
          <p class="px-[18px] py-8 text-[13px] text-muted-foreground">{props.empty}</p>
        ) : (
          <For each={dayKeys()}>
            {key => {
              const group = () => grouped().byKey.get(key)
              const label = () => {
                const g = group()
                return g ? heading(g.bucket) : ''
              }
              return (
                <div role="group" aria-label={label()}>
                  <div class="flex h-[34px] items-center gap-2.5 px-[18px]" aria-hidden="true">
                    <span class="section-label text-muted-foreground">{label()}</span>
                    <span class="font-mono text-[11.5px] text-subtle">{num(group()?.rows.length ?? 0)}</span>
                  </div>
                  <For each={group()?.rows ?? []}>
                    {row => {
                      const ready = row.state === 'ready' ? row : undefined
                      const failed = row.state === 'failed' ? row.error : undefined
                      const sub = !failed
                        ? row.cwd
                        : row.title
                          ? `${t('common.couldNotRead')}: ${failed.reason}`
                          : failed.reason
                      const hit = () => props.hits.get(row.traceId)
                      const active = () =>
                        row.lastActiveAt ? fmt.formatActive(row.lastActiveAt, locale(), props.now) : dash()
                      return (
                        <div
                          id={optId(row.traceId)}
                          role="option"
                          aria-selected={props.selected === row.traceId}
                          data-trace-id={row.traceId}
                          data-agent={row.agent}
                          title={errorTitle(row)}
                          class={`${S.row} ${props.selected === row.traceId ? S.sel : 'hover:bg-accent'}`}
                          onClick={() => props.onSelect(row.traceId)}
                          onDblClick={() => props.onOpen(row.traceId)}
                        >
                          <AgentMark id={row.agent} />
                          <div class="flex min-w-0 flex-1 flex-col gap-[3px]">
                            <span
                              class={`truncate text-[14px] ${failed && !row.title ? 'text-muted-foreground' : 'text-foreground'}`}
                            >
                              {row.title || (failed ? t('common.couldNotRead') : dash())}
                            </span>
                            <span class="truncate text-[12px] text-subtle">
                              {hit() ? (
                                contentMatch(hit()!)
                              ) : (
                                <>
                                  {names().get(row.agent) ?? row.agent}
                                  {sub && (
                                    <>
                                      {' '}
                                      · <span class={failed ? '' : 'font-mono'}>{sub}</span>
                                    </>
                                  )}
                                </>
                              )}
                            </span>
                          </div>
                          <div class="flex w-16 shrink-0 items-center gap-2">
                            {(ready?.compactions ?? 0) > 0 && (
                              <span title={t('browser.hasCompaction')} class="text-muted-foreground">
                                <Icon name="compact" />
                              </span>
                            )}
                            {(ready?.subagents ?? 0) > 0 && (
                              <span title={t('browser.hasSubagents')} class="text-[var(--kind-subagent)]">
                                <Icon name="subagent" />
                              </span>
                            )}
                            {(ready?.failedTools ?? 0) > 0 && (
                              <span
                                class="flex items-center gap-[3px] text-destructive"
                                title={plural(ready!.failedTools!, 'browser.failedToolsOne', 'browser.failedTools')}
                              >
                                <Icon name="warning" size={13} />
                                <span class="font-mono text-[11px]">{ready!.failedTools}</span>
                              </span>
                            )}
                          </div>
                          <span class={`w-[60px] ${S.cell}`}>{numOpt(ready?.turns)}</span>
                          <span class={`w-[70px] ${S.cell}`}>{numOpt(ready?.requests)}</span>
                          <span class={`w-[76px] ${S.cell}`}>
                            {fmt.formatOptional(ready?.inputTokens, fmt.formatTokens, dash())}
                          </span>
                          <span class={`w-[70px] ${S.cell}`}>
                            {fmt.formatOptional(ready?.durationMs, v => dur(v), dash())}
                          </span>
                          <span class="w-[70px] shrink-0 text-right text-[12.5px] text-subtle">{active()}</span>
                        </div>
                      )
                    }}
                  </For>
                </div>
              )
            }}
          </For>
        )}
      </div>
    </div>
  )
}

export function SessionPreview(props: {
  row: SessionListRow
  agents: AgentListEntry[]
  pricesVersion?: string
  now: number
  hit?: SessionContentHit
  onOpen: (traceId: string) => void
}) {
  const ready = () => (props.row.state === 'ready' ? props.row : undefined)
  const failed = () => (props.row.state === 'failed' ? props.row.error : undefined)
  const agent = () => props.agents.find(a => a.id === props.row.agent)?.displayName ?? props.row.agent
  const when = () => (props.row.lastActiveAt ? fmt.formatWhen(props.row.lastActiveAt, locale(), props.now) : '')
  const pair = (a: string, b: string) => (a === dash() && b === dash() ? dash() : `${a} · ${b}`)
  const speed = () => {
    const r = ready()?.tokensPerSecond
    return r != null && Number.isFinite(r) && r >= 0 ? tps(r) : undefined
  }
  const shape = () => ready()?.shape ?? []
  const maxShape = () => Math.max(1, ...shape())
  const slot = () => SHAPE_W / Math.max(1, shape().length)
  const hitLabel = (k: SessionContentHit['kind']) =>
    t(
      k === 'assistant'
        ? 'inspector.titles.reply'
        : k === 'reasoning'
          ? 'inspector.titles.reasoning'
          : 'browser.toolResult',
    )
  const m = (v: string, l: string, tone?: 'default' | 'muted', title?: string, testId?: string) => (
    <Metric value={v} label={l} tone={tone} title={title} testId={testId} />
  )
  const duration = () => fmt.formatOptional(ready()?.durationMs, dur, dash())
  const costTone = () => (ready()?.requests && ready()?.cost?.status === 'none' ? 'muted' : 'default')
  const costTip = () => (props.pricesVersion === undefined ? undefined : costBasisText(props.pricesVersion))

  return (
    <>
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <AgentMark id={props.row.agent} />
          <span class="text-[12.5px] text-muted-foreground">{[agent(), when()].filter(Boolean).join(' · ')}</span>
        </div>
        <h2 class={S.title}>{props.row.title || (failed() ? t('common.couldNotRead') : dash())}</h2>
        {props.row.cwd && (
          <span class="font-mono text-[12px] text-subtle [overflow-wrap:anywhere]">{props.row.cwd}</span>
        )}
      </div>
      {failed() && (
        <div class={S.errBox} data-testid="read-error">
          <span class="font-semibold text-foreground">{t('common.couldNotRead')}</span>
          {failed()!.file && (
            <span class="font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">
              {failed()!.file}
              {failed()!.line !== undefined ? ` · ${t('common.line', { line: failed()!.line! })}` : ''}
            </span>
          )}
          <span class="text-muted-foreground [overflow-wrap:anywhere]">{failed()!.reason}</span>
          <UnknownFormatHint reason={failed()!.reason} />
        </div>
      )}
      <div class="flex flex-col gap-2">
        <span class="section-label text-muted-foreground">{t('browser.shape')}</span>
        {shape().length > 0 ? (
          <svg
            width={SHAPE_W}
            height={SHAPE_H}
            viewBox={`0 0 ${SHAPE_W} ${SHAPE_H}`}
            class="block max-w-full"
            role="img"
            aria-label={t('browser.shape')}
          >
            <For each={shape()}>
              {(v, i) => {
                const h = () => Math.max(1, (v / maxShape()) * SHAPE_MAX)
                const x = () => i() * slot() + Math.max(0, (slot() - SHAPE_BAR) / 2)
                return (
                  <rect
                    x={x()}
                    y={SHAPE_BASE - h()}
                    width={Math.min(SHAPE_BAR, slot())}
                    height={h()}
                    rx="0.8"
                    fill="var(--kind-request)"
                  />
                )
              }}
            </For>
            <line x1="0" y1={SHAPE_BASE} x2={SHAPE_W} y2={SHAPE_BASE} stroke="var(--input)" />
          </svg>
        ) : (
          <p class="m-0 flex h-[46px] items-center text-[12px] text-subtle">
            {props.row.state === 'pending'
              ? t('browser.shapePending')
              : props.row.state === 'failed'
                ? dash()
                : t('browser.shapeMissing')}
          </p>
        )}
      </div>
      <div class="grid grid-cols-2 gap-x-3 gap-y-4">
        {m(duration(), t('browser.durationLabel'))}
        {m(numOpt(ready()?.requests), t('browser.requestsLabel'))}
        {m(fmt.formatInOut(ready()?.inputTokens, ready()?.outputTokens, dash()), t('browser.tokensInOut'))}
        {speed() && m(speed()!, t('speed.label'), undefined, t('speed.basis'), 'list-speed')}
        {m(pair(numOpt(ready()?.compactions), numOpt(ready()?.subagents)), t('browser.compactionsSubagents'))}
        {m(listCostText(ready()?.requests, ready()?.cost), t('cost.label'), costTone(), costTip(), 'list-cost')}
      </div>
      {props.hit ? (
        <div class="flex flex-col gap-2" data-testid="content-match">
          <span class="section-label text-muted-foreground">{hitLabel(props.hit.kind)}</span>
          <p class={`${S.body} whitespace-pre-wrap`}>{contentMatch(props.hit)}</p>
        </div>
      ) : (
        props.row.firstPrompt && (
          <div class="flex min-h-0 flex-col gap-2">
            <span class="section-label text-muted-foreground">{t('browser.firstPrompt')}</span>
            <p class={`${S.body} line-clamp-[9] whitespace-pre-line`}>{props.row.firstPrompt}</p>
          </div>
        )
      )}
      <Btn disabled={props.row.state === 'failed'} class={S.open} onClick={() => props.onOpen(props.row.traceId)}>
        {t(props.hit ? 'browser.openMatch' : 'common.openSession')}
        <Icon name="arrowRight" size={15} />
      </Btn>
    </>
  )
}
