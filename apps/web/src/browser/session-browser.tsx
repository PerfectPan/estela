import type { SessionContentHit, SessionListRow } from '@rivus/estela-core'
import type { JSX } from 'solid-js'
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount } from 'solid-js'
import { AgentMark, Btn, ConnectionLost, Icon, Reload } from '@/components/common.tsx'
import { num } from '@/i18n/locale-format.ts'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { translate as t } from '@/i18n/locale.ts'
import { elRef } from '@/lib/format.ts'
import { connectionLost } from '@/shell/client.ts'
import { createSessionStore, type PickerCatalog } from '@/shell/session-store.ts'
import { TopBar } from '@/shell/top-bar.tsx'
import { SessionList, SessionPreview } from './session-views.tsx'

const [SEARCH_DEBOUNCE_MS, VISIBLE_FIRST, PENDING_POLL_MS, PROJECT_LIMIT] = [160, 40, 3_000, 8]
const FLAG_ITEMS = [
  ['compaction', 'has-compaction', 'browser.hasCompaction'],
  ['subagents', 'has-subagents', 'browser.hasSubagents'],
  ['failed', 'has-failed-tools', 'browser.hasFailedTools'],
] as const
const S = {
  rail: 'flex w-[216px] shrink-0 flex-col gap-[22px] overflow-y-auto border-r border-border px-3 py-[18px]',
  row: 'flex min-h-8 w-full shrink-0 items-center justify-between gap-2 rounded-[7px] px-2.5 text-left text-[13px]',
  on: 'bg-muted text-foreground',
  off: 'text-muted-foreground hover:bg-accent hover:text-foreground',
  chkLbl:
    'flex h-7 cursor-pointer items-center gap-[9px] px-2.5 text-[13px] text-muted-foreground hover:text-foreground',
  chkBox:
    'flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border peer-focus-visible:ring-2 peer-focus-visible:ring-ring',
  sWrap:
    'flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[9px] border border-input bg-muted px-3.5 focus-within:border-ring',
  sIn: 'h-full min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-subtle',
  sort: 'flex h-10 shrink-0 items-center rounded-[9px] border border-input px-3.5 text-[13px] text-foreground',
  preview: 'flex w-[340px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-border bg-secondary p-[22px]',
  footer: 'flex h-10 shrink-0 items-center gap-2.5 border-t border-border px-[18px] text-[12px] text-subtle',
} as const

export function SessionBrowser(props: {
  onOpen: (traceId: string, hit: SessionContentHit | undefined) => void
  problem?: 'invalid' | 'same'
  previewAction?: (row: SessionListRow, catalog: PickerCatalog) => JSX.Element
}) {
  const store = createSessionStore()
  const [input, setInput] = createSignal('')
  const [agent, setAgent] = createSignal<string>()
  const [project, setProject] = createSignal<string>()
  const [flags, setFlags] = createSignal({ compaction: false, subagents: false, failed: false })
  const [preferredId, setPreferredId] = createSignal<string>()
  const [now, setNow] = createSignal(Date.now())
  const [submitted, setSubmitted] = createSignal(false)
  const [searchBox, listEl] = [elRef<HTMLInputElement>(), elRef<HTMLDivElement>()]
  const searchLabel = () => t(store.contentEnabled() ? 'browser.searchContent' : 'browser.search')

  const projects = createMemo(() => {
    const counts = new Map<string, number>()
    for (const r of store.rows()) {
      if (r.project && (!agent() || r.agent === agent())) {
        counts.set(r.project, (counts.get(r.project) ?? 0) + 1)
      }
    }
    const shown = [...counts.entries()]
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, PROJECT_LIMIT)
    const cur = project()
    if (cur && !shown.some(([name]) => name === cur)) {
      shown.push([cur, counts.get(cur) ?? 0])
    }
    return shown
  })

  const visible = createMemo((): SessionListRow[] => {
    const [matches, f] = [store.matches(), flags()]
    return store
      .rows()
      .filter(
        r =>
          (!matches || matches.has(r.traceId))
          && (!agent() || r.agent === agent())
          && (!project() || r.project === project())
          && (!f.compaction || (r.state === 'ready' && (r.compactions ?? 0) > 0))
          && (!f.subagents || (r.state === 'ready' && (r.subagents ?? 0) > 0))
          && (!f.failed || (r.state === 'ready' && (r.failedTools ?? 0) > 0)),
      )
  })
  const selectedRow = createMemo(() => visible().find(r => r.traceId === preferredId()) ?? visible()[0])
  const selectedId = createMemo(() => selectedRow()?.traceId)
  createEffect(() => setPreferredId(selectedId()))

  function openRow(traceId: string | undefined): void {
    const row = traceId ? store.rows().find(item => item.traceId === traceId) : undefined
    if (row && row.state !== 'failed') {
      props.onOpen(row.traceId, store.hits().get(row.traceId))
    }
  }
  const pendingOnScreen = () =>
    visible()
      .slice(0, VISIBLE_FIRST)
      .filter(r => r.state === 'pending')
      .map(r => r.traceId)

  createEffect(
    on(
      () => [agent(), project(), flags(), store.matches(), store.loaded()],
      () => {
        const first = pendingOnScreen()
        if (first.length) {
          store.prioritize(first)
        }
      },
      { defer: true },
    ),
  )

  function onListKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const row = selectedRow()
      if (!row) {
        return
      }
      const rows = visible()
      const next = rows[Math.min(rows.length - 1, Math.max(0, rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)))]!
      setPreferredId(next.traceId)
      listEl.el?.querySelector(`[data-trace-id="${CSS.escape(next.traceId)}"]`)?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && selectedId()) {
      e.preventDefault()
      openRow(selectedId())
    }
  }

  createEffect(() => {
    if (submitted() && (selectedId() || !store.searching())) {
      setSubmitted(false)
      openRow(selectedId())
    }
  })

  function onSearchKey(e: KeyboardEvent): void {
    if (e.isComposing) {
      return
    }
    if (e.key === 'Escape') {
      searchBox.el?.blur()
    } else if (e.key !== 'Enter') {
      onListKey(e)
    } else {
      e.preventDefault()
      if (selectedId() || !store.searching()) {
        openRow(selectedId())
      } else {
        store.search(input())
        setSubmitted(true)
      }
    }
  }

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchBox.el?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    const poll = setInterval(() => {
      if (store.pending() > 0) {
        store.prioritize(pendingOnScreen())
      }
    }, PENDING_POLL_MS)
    onCleanup(() => {
      window.removeEventListener('keydown', onKey)
      clearInterval(clock)
      clearInterval(poll)
    })
  })

  const empty = () =>
    store.searching()
      ? t(store.contentEnabled() ? 'browser.searching' : 'common.loading')
      : t(store.rows().length === 0 ? 'browser.noSessions' : 'browser.noMatches')
  const totalAgents = () => store.agents().reduce((s, a) => s + a.count, 0)
  const group = (label: string, body: JSX.Element) => (
    <div class="flex flex-col gap-0.5">
      <span class="rail-label px-2.5 pb-1.5 text-subtle">{label}</span>
      {body}
    </div>
  )
  const filterRow = (
    active: () => boolean,
    label: () => string,
    count: () => number,
    onClick: () => void,
    mark?: string,
    detail?: () => string | undefined,
  ) => (
    <Btn aria-pressed={active()} data-agent={mark} class={`${S.row} ${active() ? S.on : S.off}`} onClick={onClick}>
      <span class="flex min-w-0 items-center gap-[9px] py-1">
        {mark && <AgentMark id={mark} />}
        <span class="min-w-0">
          <span class="block truncate">{label()}</span>
          {detail?.() && (
            <span class="block truncate font-mono text-[11px] text-subtle" title={detail()}>
              {detail()}
            </span>
          )}
        </span>
      </span>
      <span class="shrink-0 font-mono text-[11.5px] text-subtle">{num(count())}</span>
    </Btn>
  )

  return (
    <div class="flex h-full min-h-0 flex-col bg-background text-foreground">
      <TopBar jumpLabel="browser.searchSessions" searchIcon onJump={() => searchBox.el?.focus()} />
      {props.problem && (
        <div role="alert" class="flex items-center gap-3 border-b border-border bg-secondary px-5 py-2">
          {c(props.problem)}
          <a href="#/" class="text-link hover:underline">
            {t('report.close')}
          </a>
        </div>
      )}
      <div class="flex min-h-0 flex-1">
        <aside class={S.rail} aria-label={t('browser.agents')}>
          {group(
            t('browser.agents'),
            <>
              {filterRow(
                () => !agent(),
                () => t('browser.allAgents'),
                totalAgents,
                () => setAgent(undefined),
              )}
              <For each={store.agents()}>
                {a =>
                  filterRow(
                    () => agent() === a.id,
                    () => a.displayName,
                    () => a.count,
                    () => setAgent(agent() === a.id ? undefined : a.id),
                    a.id,
                    () => (a.count === 0 && a.checked ? t('browser.checked', { path: a.checked }) : undefined),
                  )
                }
              </For>
            </>,
          )}
          {projects().length > 0
            && group(
              t('browser.projects'),
              <For each={projects()}>
                {([name, cnt]) =>
                  filterRow(
                    () => project() === name,
                    () => name,
                    () => cnt,
                    () => setProject(project() === name ? undefined : name),
                  )
                }
              </For>,
            )}
          {group(
            t('browser.showOnly'),
            <For each={FLAG_ITEMS}>
              {([key, name, label]) => (
                <label class={S.chkLbl}>
                  <input
                    type="checkbox"
                    name={name}
                    id={name}
                    class="peer sr-only"
                    checked={flags()[key]}
                    onChange={e => setFlags(prev => ({ ...prev, [key]: e.currentTarget.checked }))}
                  />
                  <span
                    class={`${S.chkBox} ${flags()[key] ? 'border-kind-request bg-kind-request' : 'border-input'}`}
                    aria-hidden="true"
                  >
                    {flags()[key] && <Icon name="check" size={10} class="text-background" strokeWidth="3" />}
                  </span>
                  {t(label)}
                </label>
              )}
            </For>,
          )}
        </aside>
        <main class="flex min-w-0 flex-1 flex-col">
          <div class="flex flex-col gap-4 border-b border-border px-[18px] pb-[18px] pt-[26px]">
            <div class="flex items-baseline gap-3">
              <h1 class="m-0 text-[26px] font-semibold tracking-[-0.02em]">{t('browser.title')}</h1>
              <span class="text-[14px] text-muted-foreground">
                {t('browser.onThisMachine', { count: num(store.rows().length) })}
              </span>
              {store.pending() > 0 && (
                <span class="text-[12px] text-subtle" data-testid="summarizing">
                  {t('browser.summarizing', { count: num(store.pending()) })}
                </span>
              )}
            </div>
            <div class="flex items-center gap-2.5">
              <label class={S.sWrap}>
                <Icon name="search" size={16} class="shrink-0 text-muted-foreground" />
                <input
                  ref={searchBox.set}
                  type="search"
                  id="session-search"
                  name="session-search"
                  class={S.sIn}
                  maxlength={1000}
                  autocomplete="off"
                  placeholder={searchLabel()}
                  aria-label={searchLabel()}
                  value={input()}
                  onInput={e => {
                    setSubmitted(false)
                    setInput(e.currentTarget.value)
                    store.search(e.currentTarget.value, SEARCH_DEBOUNCE_MS)
                  }}
                  onBlur={() => setSubmitted(false)}
                  onKeyDown={onSearchKey}
                />
              </label>
              <div class={S.sort}>{t('browser.sortLastActive')}</div>
            </div>
            {((store.searching() && visible().length > 0) || store.skipped() > 0) && (
              <div role="status" class="flex gap-3 text-[12px] text-muted-foreground">
                {store.searching() && visible().length > 0 && <span>{t('browser.searching')}</span>}
                {store.skipped() > 0 && <span>{t('browser.searchSkipped', { count: num(store.skipped()) })}</span>}
              </div>
            )}
            {!connectionLost() && store.error() && (
              <div class="flex items-center gap-3" role="alert">
                <p class="m-0 text-[13px] text-muted-foreground">
                  {t('browser.connectionError', { reason: store.error()! })}
                </p>
                <Reload />
              </div>
            )}
            {connectionLost() && <ConnectionLost />}
          </div>
          <SessionList
            ref={listEl.set}
            agents={store.agents()}
            rows={visible()}
            hits={store.hits()}
            now={now()}
            selected={selectedId()}
            empty={store.loaded() ? empty() : t('common.loading')}
            onSelect={setPreferredId}
            onOpen={openRow}
            onKeyDown={onListKey}
          />
          <footer class={S.footer}>
            <Icon name="terminal" size={14} />
            <span class="font-mono">npx @rivus/estela</span>
            <span>· {t('common.nothingLeaves')}</span>
          </footer>
        </main>
        <aside class={S.preview}>
          {selectedRow() && (
            <>
              <SessionPreview
                row={selectedRow()!}
                hit={store.hits().get(selectedRow()!.traceId)}
                agents={store.agents()}
                pricesVersion={store.pricesVersion()}
                now={now()}
                onOpen={openRow}
              />
              {props.previewAction?.(selectedRow()!, store)}
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
