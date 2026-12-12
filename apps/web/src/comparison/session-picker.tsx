import type { SessionListRow } from '@rivus/estela-rpc'
import { createMemo, createSignal, For, Match, onMount, Show, Switch } from 'solid-js'
import { createSessionStore } from '@/browser/session-store.ts'
import { SearchIcon } from '@/components/icons.tsx'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { locale, translate as t } from '@/i18n/locale.ts'
import { formatNumber, formatWhen } from '@/lib/format.ts'
import { escapeBidi } from '@/lib/preview.ts'
import { connectionLost } from '@/shell/connection.ts'
import { ConnectionLost } from '@/shell/connection-lost.tsx'
import { comparisonHash, isCatalogId } from '@/shell/router.ts'

const PAGE = 40

export type PickerCatalog = Pick<ReturnType<typeof createSessionStore>, 'agents' | 'rows' | 'error' | 'loaded'>

export function SessionPicker(props: {
  side: 'A' | 'B'
  ids: [string] | [string, string]
  catalog?: PickerCatalog
  onClose: () => void
}) {
  const catalog = props.catalog ?? createSessionStore()
  const [query, setQuery] = createSignal('')
  const [limit, setLimit] = createSignal(PAGE)
  let dialog!: HTMLDialogElement
  let input!: HTMLInputElement
  const label = () => c('choose', { side: props.side })
  const names = createMemo(() => new Map(catalog.agents().map(agent => [agent.id, agent.displayName])))
  const agentName = (id: string) => names().get(id) ?? id
  const matches = createMemo(() => {
    const text = query().trim().toLowerCase()
    return catalog
      .rows()
      .filter(
        row =>
          !text
          || [row.title, row.firstPrompt, row.cwd, agentName(row.agent), row.agent].some(field =>
            field?.toLowerCase().includes(text),
          ),
      )
  })
  const selected = (row: SessionListRow) =>
    row.traceId === props.ids[0] ? 'A' : row.traceId === props.ids[1] ? 'B' : undefined
  const disabled = (row: SessionListRow) => !!row.error || !!selected(row) || !isCatalogId(row.traceId)
  function choose(row: SessionListRow) {
    if (disabled(row) || connectionLost()) {
      return
    }
    const [a, b] = props.ids
    location.hash = props.side === 'A' && b ? comparisonHash(row.traceId, b) : comparisonHash(a, row.traceId)
    dialog.close()
  }
  onMount(() => {
    dialog.showModal()
    input.focus()
  })

  return (
    <dialog
      ref={element => {
        dialog = element
      }}
      role="dialog"
      aria-label={label()}
      class="session-picker"
      onClose={props.onClose}
      onKeyDown={event => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault()
          event.stopPropagation()
          input.focus()
        }
      }}
    >
      <div class="flex items-center justify-between gap-3">
        <h2 class="m-0 text-[19px] font-semibold">{label()}</h2>
        <button class="compare-action" type="button" onClick={() => dialog.close()}>
          {t('report.cancel')}
        </button>
      </div>
      <label class="flex h-10 shrink-0 items-center gap-2.5 rounded-lg border border-input bg-muted px-3 focus-within:border-ring">
        <SearchIcon size={16} />
        <input
          ref={element => {
            input = element
          }}
          type="search"
          aria-label={c('filter')}
          placeholder={c('filter')}
          autocomplete="off"
          class="min-w-0 flex-1 bg-transparent outline-none"
          onInput={event => {
            setQuery(event.currentTarget.value)
            setLimit(PAGE)
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.isComposing) {
              const row = matches().find(item => !disabled(item))
              if (row) {
                choose(row)
              }
            }
          }}
        />
      </label>
      <Switch>
        <Match when={connectionLost()}>
          <ConnectionLost />
        </Match>
        <Match when={catalog.error()}>
          {reason => <p role="alert">{t('browser.connectionError', { reason: escapeBidi(reason()) })}</p>}
        </Match>
        <Match when={!catalog.loaded()}>
          <p role="status">{t('common.loading')}</p>
        </Match>
        <Match when={catalog.loaded()}>
          <div class="picker-list">
            <For each={matches().slice(0, limit())}>
              {row => (
                <button type="button" disabled={disabled(row)} onClick={() => choose(row)}>
                  <span class="flex min-w-0 flex-col gap-1">
                    <bdi class="truncate font-medium" dir="auto">
                      {escapeBidi(row.title || row.firstPrompt || row.traceId)}
                    </bdi>
                    <span class="truncate text-[12px] text-muted-foreground">
                      <bdi dir="auto">{escapeBidi(agentName(row.agent))}</bdi>
                      <Show when={row.cwd}>
                        {cwd => (
                          <>
                            {' '}
                            · <bdi dir="auto">{escapeBidi(cwd())}</bdi>
                          </>
                        )}
                      </Show>
                    </span>
                  </span>
                  <span class="shrink-0 text-right text-[12px] text-muted-foreground">
                    <Show
                      when={!row.error && selected(row)}
                      fallback={
                        row.error
                          ? t('common.couldNotRead')
                          : row.lastActiveAt
                            ? formatWhen(row.lastActiveAt, locale())
                            : t('common.dash')
                      }
                    >
                      {side => c('selected', { side: side() })}
                    </Show>
                    <span class="block font-mono text-[11px]">{row.traceId.slice(0, 8)}</span>
                  </span>
                </button>
              )}
            </For>
            <Show when={!matches().some(row => !disabled(row))}>
              <p role="status">{matches().length || !query().trim() ? c('empty') : t('browser.noMatches')}</p>
            </Show>
            <Show when={matches().length > limit()}>
              <button type="button" onClick={() => setLimit(n => n + PAGE)}>
                {c('more', { count: formatNumber(matches().length - limit(), locale()) })}
              </button>
            </Show>
          </div>
        </Match>
      </Switch>
    </dialog>
  )
}
