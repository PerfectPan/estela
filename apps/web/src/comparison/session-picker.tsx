import type { SessionListRow } from '@rivus/estela-core'
import { createMemo, createSignal, For, onMount, Show } from 'solid-js'
import { Btn, ConnectionLost, Icon } from '@/components/common.tsx'
import { dash, num, when } from '@/i18n/locale-format.ts'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { translate as t } from '@/i18n/locale.ts'
import { escapeBidi } from '@/lib/event-text.ts'
import { elRef } from '@/lib/format.ts'
import { connectionLost } from '@/shell/client.ts'
import { comparisonHash, isCatalogId } from '@/shell/router.ts'
import { createSessionStore, type PickerCatalog } from '@/shell/session-store.ts'

const PAGE = 40
export const ACTION_BUTTON =
  'inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-input bg-background px-3 text-[13px] font-medium text-foreground hover:enabled:bg-accent disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-kind-request focus-visible:-outline-offset-2'
const S = {
  dialog:
    'm-auto max-h-[78vh] w-[min(580px,94vw)] rounded-xl border border-input bg-background p-[18px] text-foreground open:flex open:flex-col open:gap-3.5 backdrop:bg-black/45',
  search:
    'flex h-10 shrink-0 items-center gap-2.5 rounded-lg border border-input bg-muted px-3 focus-within:border-ring',
  item: 'flex w-full items-center justify-between gap-[15px] border-t border-border p-2.5 text-left hover:enabled:bg-accent disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-kind-request focus-visible:-outline-offset-2',
} as const

export function SessionPicker(props: {
  side: 'A' | 'B'
  ids: [string] | [string, string]
  catalog?: PickerCatalog
  onClose: () => void
}) {
  const catalog = props.catalog ?? createSessionStore()
  const [query, setQuery] = createSignal('')
  const [limit, setLimit] = createSignal(PAGE)
  const [dialog, input] = [elRef<HTMLDialogElement>(), elRef<HTMLInputElement>()]
  const label = () => c('choose', { side: props.side })
  const names = createMemo(() => new Map(catalog.agents().map(a => [a.id, a.displayName])))
  const agentName = (id: string) => names().get(id) ?? id
  const matches = createMemo(() => {
    const q = query().trim().toLowerCase()
    return catalog
      .rows()
      .filter(
        r => !q || [r.title, r.firstPrompt, r.cwd, agentName(r.agent), r.agent].some(f => f?.toLowerCase().includes(q)),
      )
  })
  const selected = (r: SessionListRow) =>
    r.traceId === props.ids[0] ? 'A' : r.traceId === props.ids[1] ? 'B' : undefined
  const disabled = (r: SessionListRow) => r.state === 'failed' || !!selected(r) || !isCatalogId(r.traceId)
  function choose(r: SessionListRow) {
    if (disabled(r) || connectionLost()) {
      return
    }
    const [a, b] = props.ids
    location.hash = props.side === 'A' && b ? comparisonHash(r.traceId, b) : comparisonHash(a, r.traceId)
    dialog.el?.close()
  }
  onMount(() => (dialog.el?.showModal(), input.el?.focus()))
  const onDialogKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      e.stopPropagation()
      input.el?.focus()
    }
  }
  const onInputKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.isComposing) {
      const r = matches().find(item => !disabled(item))
      if (r) {
        choose(r)
      }
    }
  }
  const renderList = () => {
    if (connectionLost()) {
      return <ConnectionLost />
    }
    if (catalog.error()) {
      return <p role="alert">{t('browser.connectionError', { reason: escapeBidi(catalog.error()!) })}</p>
    }
    if (!catalog.loaded()) {
      return <p role="status">{t('common.loading')}</p>
    }
    return (
      <div class="overflow-y-auto overscroll-contain">
        <For each={matches().slice(0, limit())}>
          {r => {
            const sel = selected(r)
            const statusText =
              r.state !== 'failed' && sel
                ? c('selected', { side: sel })
                : r.state === 'failed'
                  ? t('common.couldNotRead')
                  : r.lastActiveAt
                    ? when(r.lastActiveAt)
                    : dash()
            return (
              <Btn disabled={disabled(r)} class={S.item} onClick={() => choose(r)}>
                <span class="flex min-w-0 flex-col gap-1">
                  <bdi class="truncate font-medium" dir="auto">
                    {escapeBidi(r.title || r.firstPrompt || r.traceId)}
                  </bdi>
                  <span class="truncate text-[12px] text-muted-foreground">
                    <bdi dir="auto">{escapeBidi(agentName(r.agent))}</bdi>
                    {r.cwd && (
                      <>
                        {' '}
                        · <bdi dir="auto">{escapeBidi(r.cwd)}</bdi>
                      </>
                    )}
                  </span>
                </span>
                <span class="shrink-0 text-right text-[12px] text-muted-foreground">
                  {statusText}
                  <span class="block font-mono text-[11px]">{r.traceId.slice(0, 8)}</span>
                </span>
              </Btn>
            )
          }}
        </For>
        {!matches().some(r => !disabled(r)) && (
          <p role="status">{matches().length || !query().trim() ? c('empty') : t('browser.noMatches')}</p>
        )}
        {matches().length > limit() && (
          <Btn class={S.item} onClick={() => setLimit(n => n + PAGE)}>
            {c('more', { count: num(matches().length - limit()) })}
          </Btn>
        )}
      </div>
    )
  }
  return (
    <dialog
      ref={dialog.set}
      role="dialog"
      aria-label={label()}
      class={S.dialog}
      onClose={props.onClose}
      onKeyDown={onDialogKey}
    >
      <div class="flex items-center justify-between gap-3">
        <h2 class="m-0 text-[19px] font-semibold">{label()}</h2>
        <Btn class={ACTION_BUTTON} onClick={() => dialog.el?.close()}>
          {t('report.cancel')}
        </Btn>
      </div>
      <label class={S.search}>
        <Icon name="search" size={16} />
        <input
          ref={input.set}
          type="search"
          aria-label={c('filter')}
          placeholder={c('filter')}
          autocomplete="off"
          class="min-w-0 flex-1 bg-transparent outline-none"
          onInput={e => (setQuery(e.currentTarget.value), setLimit(PAGE))}
          onKeyDown={onInputKey}
        />
      </label>
      {renderList()}
    </dialog>
  )
}

export function CompareButton(props: { traceId: string; catalog?: PickerCatalog; disabled?: boolean }) {
  const [first, setFirst] = createSignal<string>()
  return (
    <>
      <Btn
        class={ACTION_BUTTON}
        aria-haspopup="dialog"
        disabled={props.disabled || !isCatalogId(props.traceId) || connectionLost()}
        onClick={() => setFirst(props.traceId)}
      >
        {c('title')}
      </Btn>
      <Show when={first()}>
        {id => <SessionPicker ids={[id()]} side="B" catalog={props.catalog} onClose={() => setFirst(undefined)} />}
      </Show>
    </>
  )
}
