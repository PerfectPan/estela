import type { SessionSummary } from '@rivus/agent-kit/transcript'
import type { ReportTrace, SessionContentHit } from '@rivus/estela-core'
import { DEFAULT_MAX_STRING, type Trace, type TraceCost } from '@rivus/estela-kernel'
import type { JSX } from 'solid-js'
import { Match, onCleanup, onMount, Switch } from 'solid-js'
import { Btn, AgentMark, agentName, ConnectionLost, Metric } from '@/components/common.tsx'
import { dash, dur, num, numOpt, percent, startText, tps } from '@/i18n/locale-format.ts'
import { locale, translate as t, type MessageKey } from '@/i18n/locale.ts'
import { costBasisText, costHeadline, totalCostDetail } from '@/lib/cost-text.ts'
import { escapeBidi } from '@/lib/event-text.ts'
import * as fmt from '@/lib/format.ts'
import { Inspector } from './inspector/inspector.tsx'
import { Ledger } from './ledger/ledger.tsx'
import { hasLedgerRow } from './model/ledger-model.ts'
import {
  createSessionLoad,
  reportSession,
  type FollowControl,
  type LoadedSession,
  type SessionDriver,
} from './model/load-session.ts'
import { compareChoices, compareTarget, createWorkspaceState } from './model/workspace-state.ts'
import { ErrorPanel, LoadingPanel, ReportBanner } from './status-panels.tsx'
import { Timeline } from './timeline/timeline.tsx'

export type WorkspaceProps =
  | {
      readonly mode: 'report'
      readonly report: ReportTrace
      readonly topBar?: (crumbs: () => string[], onJump: () => void) => JSX.Element
    }
  | {
      readonly mode: 'standalone'
      readonly traceId: string
      readonly hit?: SessionContentHit
      readonly connect: () => Promise<SessionDriver>
      readonly lost?: () => boolean
      readonly topBar?: (crumbs: () => string[], onJump: () => void, ready: () => boolean) => JSX.Element
    }
  | {
      readonly mode: 'embedded'
      readonly connect: () => Promise<SessionDriver>
      readonly actions?: (traceId: () => string) => JSX.Element
    }

const cnt = (n: number | undefined, one: MessageKey, many: MessageKey) => t(n === 1 ? one : many)
const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)
const S = {
  notice: 'm-0 shrink-0 border-b border-border bg-secondary px-5 py-1.5 text-[12px] text-muted-foreground',
  hdr: 'flex shrink-0 items-end justify-between gap-8 border-b border-border px-5 pt-5 pb-4',
  ehdr: 'flex min-h-[38px] shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-4 py-1.5',
  cwd: 'min-w-0 truncate font-mono text-[12px] [unicode-bidi:isolate]',
  h1: 'm-0 truncate text-[26px] leading-[1.25] font-semibold tracking-[-0.02em] [unicode-bidi:isolate]',
  jump: 'flex h-[26px] shrink-0 items-center gap-2 rounded-[var(--radius)] border border-input bg-background px-2.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground',
  kbd: 'rounded border border-input px-1 py-px font-mono text-[10.5px] leading-none text-subtle',
} as const

function SessionHeader(p: {
  trace: Trace
  summary: SessionSummary
  cost: TraceCost
  embedded?: boolean
  actions?: JSX.Element
  onJump?: () => void
}) {
  const speed = () => (p.summary.tokensPerSecond === undefined ? undefined : tps(p.summary.tokensPerSecond))
  const started = () => p.trace.session.startedAt ?? p.trace.events[0]?.ts
  const failed = () => p.summary.failedTools ?? 0
  const cost = () => costHeadline(p.cost.total)
  const costLabel = () => {
    const [h, r] = [cost(), p.cost.total.cacheHitRate]
    const note =
      (h.kind === 'unavailable' || h.kind === 'priced' ? h.note : undefined)
      ?? (r === undefined ? undefined : t('cost.hitRate', { value: percent(r) }))
    return note ? `${t('cost.label')} · ${note}` : t('cost.label')
  }
  const costTitle = () => [costBasisText(p.cost.version), ...totalCostDetail(p.cost.total)].join('\n')
  const metrics = (c: boolean) => {
    const [s, h] = [p.summary, cost()]
    const m = (v: string, l: string, tone?: 'default' | 'failed' | 'muted', title?: string, testId?: string) => (
      <Metric term compact={c} value={v} label={l} tone={tone} title={title} testId={testId} />
    )
    return (
      <>
        {m(
          fmt.formatOptional(s.durationMs, v => dur(v), dash()),
          t('workspace.duration'),
        )}
        {m(numOpt(s.turns), cnt(s.turns, 'workspace.turn', 'workspace.turns'))}
        {m(numOpt(s.requests), cnt(s.requests, 'workspace.request', 'workspace.requests'))}
        {m(fmt.formatInOut(s.inputTokens, s.outputTokens, dash()), t('workspace.tokensInOut'))}
        {speed() && m(speed()!, t('speed.label'), undefined, t('speed.basis'), 'session-speed')}
        {(!c || (s.compactions ?? 0) > 0)
          && m(numOpt(s.compactions), cnt(s.compactions, 'workspace.compaction', 'workspace.compactions'))}
        {(!c || (s.subagents ?? 0) > 0)
          && m(numOpt(s.subagents), cnt(s.subagents, 'workspace.subagent', 'workspace.subagents'))}
        {(!c || failed() > 0)
          && m(
            numOpt(s.failedTools),
            cnt(s.failedTools, 'workspace.failedTool', 'workspace.failedTools'),
            failed() > 0 ? 'failed' : 'default',
          )}
        {m(h.value, costLabel(), h.kind === 'unavailable' ? 'muted' : 'default', costTitle(), 'session-cost')}
      </>
    )
  }
  return p.embedded ? (
    <section class={S.ehdr} aria-label={p.trace.session.title || t('common.session')} data-testid="embedded-header">
      <dl class="m-0 flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-1">{metrics(true)}</dl>
      {(p.actions || p.onJump) && (
        <div class="flex shrink-0 items-center gap-2">
          {p.actions}
          {p.onJump && (
            <Btn class={S.jump} data-testid="jump-to" aria-keyshortcuts="Meta+K Control+K" onClick={() => p.onJump?.()}>
              <span>{t('common.goToEvents')}</span>
              <kbd aria-hidden="true" class={S.kbd}>
                ⌘K
              </kbd>
            </Btn>
          )}
        </div>
      )}
    </section>
  ) : (
    <section class={S.hdr} aria-label={p.trace.session.title}>
      <div class="flex min-w-0 flex-col gap-2">
        <div class="flex min-w-0 items-center gap-2.5 text-[13px] text-muted-foreground">
          <AgentMark id={p.trace.agent} />
          <span class="shrink-0">{agentName(p.trace.agent)}</span>
          {p.trace.session.cwd && (
            <>
              <span class="text-subtle">·</span>
              <span class={S.cwd} dir="auto" title={p.trace.session.cwd}>
                {escapeBidi(p.trace.session.cwd)}
              </span>
            </>
          )}
          {started() && (
            <>
              <span class="text-subtle">·</span>
              <span class="shrink-0">{startText(started()!)}</span>
            </>
          )}
        </div>
        <h1 class={S.h1} dir="auto">
          {escapeBidi(p.trace.session.title || p.trace.session.id)}
        </h1>
      </div>
      <dl class="m-0 flex shrink-0 gap-[34px]">{metrics(false)}</dl>
    </section>
  )
}

function SessionView(p: {
  session: () => LoadedSession
  report: boolean
  hit?: SessionContentHit
  follow?: FollowControl
  embedded?: boolean
  actions?: JSX.Element
  onJump?: () => void
}) {
  const state = createWorkspaceState(() => p.session())
  const [hit, model] = [p.hit, state.model()]
  const ev = hit && model.trace.events[hit.position]
  const found =
    hit
    && ev
    && ev.kind === hit.kind
    && ev.ts === hit.ts
    && ev.source.offset === hit.offset
    && ev.source.length === hit.length
    && hasLedgerRow(model, ev)
  if (found) {
    state.revealEvent(ev)
  }
  const viewNotice = () => {
    const info = p.session().trace.view
    return !info
      ? undefined
      : info.fitted && !info.withinBudget
        ? t('workspace.overBudget')
        : info.maxString < DEFAULT_MAX_STRING
          ? t(p.report ? 'report.cappedNotice' : 'workspace.cappedNotice', {
              count: num(info.maxString),
            })
          : undefined
  }
  const start = () => state.timeline().start
  const compareId = () => {
    const sel = state.selectedEventId()
    return sel && state.tab() === 'compare'
      ? compareTarget(compareChoices(state.model(), sel), state.comparePick())
      : undefined
  }
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <SessionHeader
        trace={p.session().trace}
        summary={p.session().summary}
        cost={state.cost()}
        embedded={p.embedded}
        actions={p.actions}
        onJump={p.onJump}
      />
      {hit && !found && (
        <p role="status" class={S.notice}>
          {t('workspace.matchUnavailable')}
        </p>
      )}
      {viewNotice() && (
        <p class={S.notice} data-testid="view-notice">
          {viewNotice()}
        </p>
      )}
      <Timeline state={state} compareId={compareId()} />
      <div class="flex min-h-0 flex-1">
        <Ledger state={state} start={start()} follow={p.follow} embedded={p.embedded} />
        <Inspector state={state} start={start()} embedded={p.embedded} />
      </div>
    </div>
  )
}

export function Workspace(props: WorkspaceProps) {
  const embedded = props.mode === 'embedded'
  const report = props.mode === 'report' ? props.report : undefined
  const root = fmt.elRef<HTMLDivElement>()
  const focusLedger = () => root.el?.querySelector<HTMLElement>('[data-testid="ledger"]')?.focus()

  onMount(() => {
    const ws = root.el
    if (!ws) {
      return
    }
    const owner = ws.ownerDocument
    const findTarget = embedded ? ws : owner
    const ok = (e: KeyboardEvent) => {
      const target = e.composedPath()[0] ?? e.target
      return (
        ws.isConnected
        && !ws.closest('[hidden]')
        && !e.defaultPrevented
        && !e.isComposing
        && !isEditable(target)
        && !(target instanceof Element && target.closest('[role=dialog], dialog[open]'))
      )
    }
    const find = (e: Event) => {
      if (!(e instanceof KeyboardEvent) || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || !ok(e)) {
        return
      }
      const trigger = ws.querySelector<HTMLButtonElement>('[data-testid="find-in-session"]')
      if (trigger) {
        e.preventDefault()
        e.stopPropagation()
        trigger.click()
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'k' || !ok(e)) {
        return
      }
      const scope = ws.getRootNode()
      const active = scope instanceof ShadowRoot ? scope.activeElement : owner.activeElement
      const ledger = !embedded || ws.contains(active) ? ws.querySelector<HTMLElement>('[data-testid="ledger"]') : null
      if (ledger) {
        e.preventDefault()
        ledger.focus()
      }
    }
    findTarget.addEventListener('keydown', find)
    owner.addEventListener('keydown', onKeyDown)
    onCleanup(() => {
      findTarget.removeEventListener('keydown', find)
      owner.removeEventListener('keydown', onKeyDown)
    })
  })

  const baked = report ? ({ status: 'ready', session: reportSession(report) } as const) : undefined
  const load =
    props.mode === 'report'
      ? { state: () => baked!, retry: () => {}, follow: undefined }
      : createSessionLoad(props.mode === 'standalone' ? props.traceId : '', props.connect, {
          failOnEventError: embedded,
        })
  const ready = () => {
    const s = load.state()
    return s.status === 'ready' ? s.session : undefined
  }
  const loading = () => {
    const s = load.state()
    return s.status === 'loading' ? s : undefined
  }
  const failure = () => {
    const s = load.state()
    return s.status === 'error' ? s.failure : undefined
  }
  const crumbs = () => {
    const s = ready()?.trace.session
    return [s?.cwd?.split('/').filter(Boolean).pop(), s?.title].filter((x): x is string => Boolean(x)).map(escapeBidi)
  }
  const cls = fmt.cx('flex h-full min-h-0 flex-col bg-background text-foreground', embedded && 'border-b border-border')
  return (
    <div ref={root.set} lang={locale()} class={cls}>
      {props.mode === 'report'
        ? props.topBar?.(crumbs, focusLedger)
        : props.mode === 'standalone'
          ? props.topBar?.(crumbs, focusLedger, () => ready() !== undefined)
          : undefined}
      <Switch>
        <Match when={loading()}>{p => <LoadingPanel bytesRead={p().bytesRead} totalBytes={p().totalBytes} />}</Match>
        <Match when={failure()}>{f => <ErrorPanel failure={f()} onRetry={load.retry} embedded={embedded} />}</Match>
        <Match when={ready()}>
          {session => (
            <>
              {props.mode === 'standalone' && props.lost?.() && <ConnectionLost compact />}
              {report && <ReportBanner report={report} />}
              <SessionView
                session={session}
                hit={props.mode === 'standalone' ? props.hit : undefined}
                report={report !== undefined}
                follow={load.follow}
                embedded={embedded}
                actions={props.mode === 'embedded' ? props.actions?.(() => session().traceId) : undefined}
                onJump={focusLedger}
              />
            </>
          )}
        </Match>
      </Switch>
    </div>
  )
}
