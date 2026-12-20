import type { SessionContentHit, SessionListRow } from '@rivus/estela-core'
import type { JSX } from 'solid-js'
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js'
import { ConnectionLost, Icon, Reload } from '@/components/common.tsx'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { num } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import { elRef } from '@/lib/format.ts'
import { connectionLost } from '@/shell/client.ts'
import { createSessionStore, type PickerCatalog } from '@/shell/session-store.ts'
import { TopBar } from '@/shell/top-bar.tsx'
import { BrowserRail, type BrowserFlags } from './browser-rail.tsx'
import { SessionList, SessionPreview } from './session-views.tsx'

const [SEARCH_DEBOUNCE_MS, VISIBLE_FIRST, PENDING_POLL_MS, PROJECT_LIMIT] = [160, 40, 3_000, 8]
const S = {
  sWrap:
    'flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[9px] border border-input bg-muted px-3.5 focus-within:border-ring',
  sIn: 'h-full min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-subtle',
  sort: 'flex h-10 shrink-0 items-center rounded-[9px] border border-input px-3.5 text-[13px] text-foreground',
  preview: 'flex w-[340px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-border bg-secondary p-[22px]',
  footer: 'flex h-10 shrink-0 items-center gap-2.5 border-t border-border px-[18px] text-[12px] text-subtle',
} as const

function BrowserHeader(props: {
  total: number
  pending: number
  searching: boolean
  hasVisible: boolean
  skipped: number
  error: string | undefined
  searchLabel: string
  input: string
  searchRef: (el: HTMLInputElement) => void
  onInput: (value: string) => void
  onBlur: () => void
  onKeyDown: (e: KeyboardEvent) => void
}) {
  return (
    <div class="flex flex-col gap-4 border-b border-border px-[18px] pt-[26px] pb-[18px]">
      <div class="flex items-baseline gap-3">
        <h1 class="m-0 text-[26px] font-semibold tracking-[-0.02em]">{t('browser.title')}</h1>
        <span class="text-[14px] text-muted-foreground">{t('browser.onThisMachine', { count: num(props.total) })}</span>
        {props.pending > 0 && (
          <span class="text-[12px] text-subtle" data-testid="summarizing">
            {t('browser.summarizing', { count: num(props.pending) })}
          </span>
        )}
      </div>
      <div class="flex items-center gap-2.5">
        <label class={S.sWrap}>
          <Icon name="search" size={16} class="shrink-0 text-muted-foreground" />
          <input
            ref={props.searchRef}
            type="search"
            id="session-search"
            name="session-search"
            class={S.sIn}
            maxlength={1000}
            autocomplete="off"
            placeholder={props.searchLabel}
            aria-label={props.searchLabel}
            value={props.input}
            onInput={e => props.onInput(e.currentTarget.value)}
            onBlur={props.onBlur}
            onKeyDown={props.onKeyDown}
          />
        </label>
        <div class={S.sort}>{t('browser.sortLastActive')}</div>
      </div>
      {((props.searching && props.hasVisible) || props.skipped > 0) && (
        <div role="status" class="flex gap-3 text-[12px] text-muted-foreground">
          {props.searching && props.hasVisible && <span>{t('browser.searching')}</span>}
          {props.skipped > 0 && <span>{t('browser.searchSkipped', { count: num(props.skipped) })}</span>}
        </div>
      )}
      {!connectionLost() && props.error && (
        <div class="flex items-center gap-3" role="alert">
          <p class="m-0 text-[13px] text-muted-foreground">{t('browser.connectionError', { reason: props.error })}</p>
          <Reload />
        </div>
      )}
      {connectionLost() && <ConnectionLost />}
    </div>
  )
}

function topProjects(
  rows: readonly SessionListRow[],
  agent: string | undefined,
  current: string | undefined,
): [string, number][] {
  const counts = new Map<string, number>()
  for (const r of rows) {
    if (r.project && (!agent || r.agent === agent)) {
      counts.set(r.project, (counts.get(r.project) ?? 0) + 1)
    }
  }
  const shown = [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, PROJECT_LIMIT)
  if (current && !shown.some(([name]) => name === current)) {
    shown.push([current, counts.get(current) ?? 0])
  }
  return shown
}

function filterSessionRows(
  rows: readonly SessionListRow[],
  matches: ReadonlySet<string> | undefined,
  agent: string | undefined,
  project: string | undefined,
  f: BrowserFlags,
): SessionListRow[] {
  return rows.filter(
    r =>
      (!matches || matches.has(r.traceId))
      && (!agent || r.agent === agent)
      && (!project || r.project === project)
      && (!f.compaction || (r.state === 'ready' && (r.compactions ?? 0) > 0))
      && (!f.subagents || (r.state === 'ready' && (r.subagents ?? 0) > 0))
      && (!f.failed || (r.state === 'ready' && (r.failedTools ?? 0) > 0)),
  )
}

export function SessionBrowser(props: {
  onOpen: (traceId: string, hit: SessionContentHit | undefined) => void
  problem?: 'invalid' | 'same'
  previewAction?: (row: SessionListRow, catalog: PickerCatalog) => JSX.Element
}) {
  const store = createSessionStore()
  const [input, setInput] = createSignal('')
  const [agent, setAgent] = createSignal<string>()
  const [project, setProject] = createSignal<string>()
  const [flags, setFlags] = createSignal<BrowserFlags>({ compaction: false, subagents: false, failed: false })
  const [preferredId, setPreferredId] = createSignal<string>()
  const [now, setNow] = createSignal(Date.now())
  const [submitted, setSubmitted] = createSignal(false)
  const [searchBox, listEl] = [elRef<HTMLInputElement>(), elRef<HTMLDivElement>()]
  const searchLabel = () => t(store.contentEnabled() ? 'browser.searchContent' : 'browser.search')

  const projects = createMemo(() => topProjects(store.rows(), agent(), project()))
  const visible = createMemo(() => filterSessionRows(store.rows(), store.matches(), agent(), project(), flags()))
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
        <BrowserRail
          agents={store.agents()}
          agent={agent()}
          onAgent={setAgent}
          projects={projects()}
          project={project()}
          onProject={setProject}
          flags={flags()}
          onToggleFlag={(key, checked) => setFlags(prev => ({ ...prev, [key]: checked }))}
        />
        <main class="flex min-w-0 flex-1 flex-col">
          <BrowserHeader
            total={store.rows().length}
            pending={store.pending()}
            searching={store.searching()}
            hasVisible={visible().length > 0}
            skipped={store.skipped()}
            error={store.error()}
            searchLabel={searchLabel()}
            input={input()}
            searchRef={searchBox.set}
            onInput={value => {
              setSubmitted(false)
              setInput(value)
              store.search(value, SEARCH_DEBOUNCE_MS)
            }}
            onBlur={() => setSubmitted(false)}
            onKeyDown={onSearchKey}
          />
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
