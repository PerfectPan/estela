import { compareSessions, snapshotPricing, type SessionComparison } from '@rivus/estela-kernel'
import { createEffect, createMemo, createSignal, For, mapArray, on, onCleanup, Show } from 'solid-js'
import { Btn, ConnectionLost } from '@/components/common.tsx'
import { dash, num, startText } from '@/i18n/locale-format.ts'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { translate as t } from '@/i18n/locale.ts'
import { escapeBidi } from '@/lib/event-text.ts'
import { connectionLost, connectSession } from '@/shell/client.ts'
import { comparisonHash } from '@/shell/router.ts'
import { TopBar } from '@/shell/top-bar.tsx'
import { createSessionLoad, type SessionDriver } from '@/workspace/model/load-session.ts'
import { LoadingPanel } from '@/workspace/status-panels.tsx'
import { ACTION_BUTTON, SessionPicker } from './session-picker.tsx'
import { ContextChart, Metrics, Tools } from './tables.tsx'

/** @internal */
export function createComparisonLoads(ids: () => [string, string], connect: () => Promise<SessionDriver>) {
  // Why: ownership follows traceId so swap preserves both views and replacing a side cancels only its stream.
  const loads = createMemo(
    mapArray(ids, traceId => {
      const [started, setStarted] = createSignal(false)
      const load = createMemo(() => (started() ? createSessionLoad(traceId, connect) : undefined))
      const state = () => load()?.state()
      const session = () => {
        const cur = state()
        return cur?.status === 'ready' ? cur.session : undefined
      }
      return { traceId, state, session, start: () => setStarted(true), retry: () => setStarted(false) }
    }),
  )
  // Why: a second load-trace on the same connection supersedes the first.
  createEffect(() => {
    const sides = loads()
    if (!sides.some(s => s.state()?.status === 'loading')) {
      sides.find(s => !s.state())?.start()
    }
  })
  return { a: () => loads()[0]!, b: () => loads()[1]! }
}

type ComparisonLoad = ReturnType<ReturnType<typeof createComparisonLoads>['a']>
type Info = SessionComparison['a']
const capLabel = (k: Info['capabilities'][number]) =>
  c(k === 'requests' ? 'requestsCapability' : k === 'subagents' ? 'subagentsCapability' : k)
const S = {
  root: 'flex h-full min-h-0 flex-col bg-background text-foreground max-[680px]:[&>header]:gap-1 max-[680px]:[&>header]:px-3 max-[680px]:[&>header_nav]:hidden max-[680px]:[&>header_kbd]:hidden max-[680px]:[&>header_button[aria-keyshortcuts]]:px-2 max-[680px]:[&>header_button[aria-keyshortcuts]_span]:sr-only',
  side: 'min-w-0 break-words max-[980px]:[&+&]:border-t max-[980px]:[&+&]:border-border max-[980px]:[&+&]:pt-3 [&_[data-testid=loading]]:mt-[18px] [&_[data-testid=loading]]:grid-cols-[minmax(0,1fr)] [&_[data-testid=loading]]:p-0',
  badge:
    'grid size-[25px] shrink-0 place-items-center rounded-md border border-[var(--selection-ring)] bg-selection font-mono',
  h2: 'mt-[9px] mb-[5px] text-[21px] font-semibold leading-[1.35] tracking-[-0.01em]',
  note: 'mt-2 text-[12px] leading-normal text-muted-foreground',
  meta: 'mt-2 max-h-[108px] overflow-y-auto text-[12px] leading-normal text-muted-foreground [&_bdi]:font-mono [&_bdi]:text-foreground [&>div>span]:me-1',
  grid: 'mb-6 grid grid-cols-2 gap-[clamp(22px,3vw,48px)] max-[980px]:grid-cols-1',
} as const

function SessionSide(p: { side: 'A' | 'B'; load: ComparisonLoad; info: Info | undefined; onChange: () => void }) {
  const id = () => p.load.traceId
  const renderBody = () => {
    const s = p.load.state()
    if (!s) {
      return (
        <p role="status" class={S.note}>
          {c('queued')}
        </p>
      )
    }
    if (s.status === 'loading') {
      return <LoadingPanel bytesRead={s.bytesRead} totalBytes={s.totalBytes} />
    }
    if (s.status === 'error') {
      const d = s.failure
      const reason =
        d.kind === 'lost'
          ? t('common.connectionLost')
          : d.kind === 'no-log'
            ? t('workspace.noLog')
            : d.kind === 'parse'
              ? escapeBidi(`${d.agent}: ${d.file}:${d.line}: ${d.reason}`)
              : d.reason.includes('unknown trace id:')
                ? c('missing')
                : escapeBidi(d.reason)
      return (
        <div role="alert">
          <h2 class={S.h2}>{t('workspace.couldNotOpen')}</h2>
          <p class={S.note}>
            <bdi dir="auto">{reason}</bdi>
          </p>
          {!connectionLost() && (
            <Btn class={`${ACTION_BUTTON} mt-2.5`} onClick={() => p.load.retry()}>
              {t('workspace.retry')}
            </Btn>
          )}
        </div>
      )
    }
    const [sess, info] = [s.session, p.info]
    const title = escapeBidi(sess.trace.session.title || dash())
    return (
      <>
        <h2 class={`${S.h2} truncate`} title={title}>
          <bdi dir="auto">{title}</bdi>
        </h2>
        <div class="flex gap-2.5 font-mono text-[12px] text-muted-foreground">
          <bdi class="truncate" dir="auto" title={escapeBidi(sess.trace.session.cwd || '')}>
            {escapeBidi(sess.trace.session.cwd || dash())}
          </bdi>
          <span title={id()}>{id().slice(0, 8)}</span>
        </div>
        {info && (
          <div class={S.meta}>
            <div>
              <span>{c('models')}</span>{' '}
              <For each={info.models} fallback={dash()}>
                {(m, i) => (
                  <>
                    {i() > 0 ? t('inspector.listSeparator') : ''}
                    <bdi dir="auto">{escapeBidi(m)}</bdi>
                  </>
                )}
              </For>
            </div>
            {info.unique.length > 0 && (
              <div>
                <span>{c('unique', { side: p.side })}</span>{' '}
                {info.unique.map(capLabel).join(t('inspector.listSeparator'))}
              </div>
            )}
            {info.aggregates > 0 && <div>{c('aggregates', { count: num(info.aggregates) })}</div>}
            {info.unpairedResults > 0 && <div>{c('unpaired', { count: num(info.unpairedResults) })}</div>}
            {info.skipped > 0 && <div>{c('skipped', { count: num(info.skipped) })}</div>}
          </div>
        )}
      </>
    )
  }
  return (
    <section class={S.side} aria-label={p.side}>
      <div class="flex items-center gap-2.5">
        <strong class={S.badge}>{p.side}</strong>
        <Show
          when={p.load.session()}
          fallback={<span class="font-mono text-muted-foreground">{id().slice(0, 8)}</span>}
        >
          {sess => (
            <span class="min-w-0 truncate">
              <bdi dir="auto">{escapeBidi(sess().trace.agent)}</bdi>
              <Show when={sess().trace.agentVersion}>
                {ver => (
                  <>
                    {' '}
                    <bdi dir="auto">{escapeBidi(ver())}</bdi>
                  </>
                )}
              </Show>
              {p.info?.startedAt && <span class="text-muted-foreground"> · {startText(p.info.startedAt)}</span>}
            </span>
          )}
        </Show>
        <div class="ml-auto flex shrink-0 items-center gap-2">
          {p.load.session() && (
            <a class={ACTION_BUTTON} href={`#/s/${id()}`}>
              {c('open', { side: p.side })}
            </a>
          )}
          <Btn class={ACTION_BUTTON} disabled={connectionLost()} aria-haspopup="dialog" onClick={p.onChange}>
            {c('change', { side: p.side })}
          </Btn>
        </div>
      </div>
      {renderBody()}
    </section>
  )
}

export function Comparison(props: { ids: [string, string] }) {
  const sides = createComparisonLoads(
    () => props.ids,
    () => connectSession('snapshot'),
  )
  const [choosing, choose] = createSignal<'A' | 'B'>()
  const comparison = createMemo(() => {
    const [a, b] = [sides.a().session(), sides.b().session()]
    return a && b ? compareSessions(a.trace, b.trace, snapshotPricing()) : undefined
  })
  const search = () => {
    if (!connectionLost()) {
      choose('B')
    }
  }
  const onKey = (e: KeyboardEvent) => {
    if (!choosing() && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      search()
    }
  }
  window.addEventListener('keydown', onKey)
  onCleanup(() => window.removeEventListener('keydown', onKey))
  createEffect(
    on(
      () => props.ids,
      () => choose(undefined),
    ),
  )

  return (
    <div class={S.root}>
      <TopBar
        crumbs={[c('title')]}
        searchIcon
        jumpLabel="browser.searchSessions"
        onJump={search}
        actions={
          <a class={ACTION_BUTTON} href={comparisonHash(props.ids[1], props.ids[0])}>
            {c('swap')}
          </a>
        }
      />
      {connectionLost() && <ConnectionLost compact />}
      <main class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto max-w-[1540px] px-[clamp(16px,3vw,48px)] pt-[18px] pb-11">
          <h1 class="sr-only">{c('title')}</h1>
          <div class={`${S.grid} border-b border-border pb-[18px]`}>
            <SessionSide side="A" load={sides.a()} info={comparison()?.a} onChange={() => choose('A')} />
            <SessionSide side="B" load={sides.b()} info={comparison()?.b} onChange={() => choose('B')} />
          </div>
          <Show when={comparison()}>
            {data => (
              <>
                <div class={S.grid}>
                  <Metrics data={data()} section="totals" />
                  <div class="min-w-0">
                    <ContextChart a={data().a.context} b={data().b.context} />
                    <Metrics data={data()} section="peaks" />
                  </div>
                </div>
                <Tools data={data()} />
              </>
            )}
          </Show>
        </div>
      </main>
      <Show when={choosing()}>
        {side => <SessionPicker side={side()} ids={props.ids} onClose={() => choose(undefined)} />}
      </Show>
    </div>
  )
}
