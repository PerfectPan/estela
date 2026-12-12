import type { WorkspaceState } from '../model/workspace-state.ts'
import { Show, createMemo } from 'solid-js'
import { ChevronDownIcon, CloseIcon, SearchIcon } from '@/components/icons.tsx'
import { locale, plural, translate as t } from '@/i18n/locale.ts'
import { isShortened } from '@/lib/event-text.ts'
import { formatNumber } from '@/lib/format.ts'

const button =
  'grid size-7 shrink-0 place-items-center rounded text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground disabled:opacity-40'

export function SearchBar(props: {
  state: WorkspaceState
  input: (element: HTMLInputElement) => void
  onClose: () => void
}) {
  const search = props.state.search
  const shortened = createMemo(() => props.state.model().trace.events.some(isShortened))
  const total = () => search.matches().length
  const status = () => {
    if (!search.pattern()) {
      return ''
    }
    const count = formatNumber(total(), locale())
    return search.index() < 0
      ? plural(total(), 'find.countOne', 'find.count', count)
      : t('find.progress', { index: formatNumber(search.index() + 1, locale()), count })
  }
  function onKey(event: KeyboardEvent): void {
    if (event.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
      return
    }
    if (event.key === 'Escape') {
      props.onClose()
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      search.jump(event.shiftKey ? -1 : 1)
    } else {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <div
      role="search"
      aria-label={t('find.label')}
      class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border bg-secondary px-4 py-1.5"
      on:keydown={onKey}
    >
      <div class="flex min-w-0 flex-[1_1_340px] items-center gap-1">
        <div class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[7px] border border-input bg-background px-2.5 text-muted-foreground focus-within:border-ring">
          <SearchIcon class="shrink-0" />
          <input
            ref={props.input}
            type="search"
            aria-label={t('find.label')}
            placeholder={t('find.label')}
            aria-describedby={shortened() ? 'search-scope' : undefined}
            autocomplete="off"
            spellcheck={false}
            maxlength={4096}
            class="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-subtle"
            value={search.query()}
            onInput={event => search.setQuery(event.currentTarget.value)}
          />
          <span role="status" class="shrink-0 font-mono text-[11.5px]">
            {status()}
          </span>
        </div>
        <button
          type="button"
          class={button}
          aria-label={t('find.previous')}
          aria-keyshortcuts="Shift+Enter"
          title={`${t('find.previous')} (Shift+Enter)`}
          disabled={!total()}
          onClick={() => search.jump(-1)}
        >
          <ChevronDownIcon size={16} class="rotate-180" />
        </button>
        <button
          type="button"
          class={button}
          aria-label={t('find.next')}
          aria-keyshortcuts="Enter"
          title={`${t('find.next')} (Enter)`}
          disabled={!total()}
          onClick={() => search.jump(1)}
        >
          <ChevronDownIcon size={16} />
        </button>
        <button
          type="button"
          class={button}
          aria-label={t('find.close')}
          aria-keyshortcuts="Escape"
          title={`${t('find.close')} (Esc)`}
          onClick={props.onClose}
        >
          <CloseIcon size={16} />
        </button>
      </div>
      <Show when={shortened()}>
        <span id="search-scope" class="text-[12px] text-muted-foreground">
          {t('find.shortened')}
        </span>
      </Show>
    </div>
  )
}
