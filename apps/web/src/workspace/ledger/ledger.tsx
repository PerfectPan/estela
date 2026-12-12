import type { VirtualRow } from '@/workspace/model/ledger-model.ts'
import type { FollowControl } from '../model/load-session.ts'
import type { WorkspaceState } from '../model/workspace-state.ts'
import type { RowContext } from './row-frame.tsx'
import { createVirtualizer } from '@tanstack/solid-virtual'
import { For, Show, createEffect, createMemo, createSignal, on, onMount, untrack } from 'solid-js'
import { translate as t } from '@/i18n/locale.ts'
import { cx } from '@/lib/cva'
import { anchorIndex, moveSelection } from '@/workspace/model/ledger-model.ts'
import { LedgerToolbar } from './ledger-toolbar.tsx'
import { LedgerRowBody } from './ledger-row-body.tsx'
import { SearchBar } from './search-bar.tsx'

/** Rows drawn above and below the viewport. With 36 px rows the DOM holds about 40 rows (S8: under 100). */
const OVERSCAN = 10

/** Distance from the bottom edge of the ledger that still counts as pinned for live auto-tail. */
const AT_BOTTOM_PX = 24

function rowId(key: string): string {
  return `ledger-row-${key.replace(/[^\w-]/g, '_')}`
}

function isAtBottom(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= AT_BOTTOM_PX
}

/**
 * The ledger: turns from `projectTurns`, or one lane per agent, with hook runs folded, virtualized
 * with `@tanstack/solid-virtual` at fixed row heights. A listbox: up / down move the selection,
 * Enter / Space toggle a turn or lane header, a subagent row, or a hook run.
 */
export function Ledger(props: { state: WorkspaceState; start: number; follow?: FollowControl; embedded?: boolean }) {
  let scroller: HTMLDivElement | undefined
  const state = props.state
  const [finding, setFinding] = createSignal(false)
  let searchInput: HTMLInputElement | undefined
  function find(): void {
    setFinding(true)
    searchInput?.focus()
    searchInput?.select()
  }
  function closeSearch(): void {
    state.search.setQuery('')
    setFinding(false)
    scroller?.focus()
  }
  const rows = state.rows
  const ctx = createMemo((): RowContext => ({
    model: state.model(),
    cost: state.cost(),
    turnCosts: state.turnCosts(),
    start: props.start,
    dim: state.dim(),
  }))
  // Turn 0 without a prompt is "Before the first prompt"; numbering then starts at its successor.
  const offset = () => (state.model().turns[0]?.turn.promptEventId ? 1 : 0)
  const turnNumber = (index: number, hasPrompt: boolean) => (hasPrompt || index > 0 ? index + offset() : undefined)

  const virtualizer = createVirtualizer({
    get count() {
      return rows().length
    },
    getScrollElement: () => scroller ?? null,
    estimateSize: index => rows()[index]?.size ?? 36,
    getItemKey: index => rows()[index]?.key ?? index,
    overscan: OVERSCAN,
  })

  const selectedIndex = createMemo(() => {
    const key = state.selectedKey()
    return key ? rows().findIndex(row => row.key === key) : -1
  })
  /** Where the keyboard continues from: the selected row, or its turn or lane header when it is hidden. */
  const anchor = createMemo(() => anchorIndex(rows(), state.model(), state.selectedKey()))
  /** `aria-activedescendant` names only a row the virtualizer has drawn. */
  const activeId = () => {
    const index = selectedIndex()
    if (index < 0 || !virtualizer.getVirtualItems().some(item => item.index === index)) {
      return undefined
    }
    return rowId(rows()[index]!.key)
  }

  let pinnedToBottom = false
  let prevLen = rows().length
  let prevTotalSize = virtualizer.getTotalSize()
  let prevSession = state.session()

  onMount(() => {
    if (scroller) {
      pinnedToBottom = isAtBottom(scroller)
    }
  })

  // Row sizes are fixed per type, so measure when rows change shape; auto-tail only when a live session
  // update grew the list while the user was pinned at the bottom and not inspecting an earlier row.
  createEffect(
    on(
      rows,
      list => {
        const currentSession = untrack(state.session)
        const sessionUpdated = currentSession !== prevSession
        const grew = list.length > prevLen
        const wasPinned =
          scroller !== undefined
          && (pinnedToBottom || prevTotalSize - scroller.scrollTop - scroller.clientHeight <= AT_BOTTOM_PX)
        const sel = untrack(selectedIndex)
        const inspectingEarlier = sel >= 0 && sel < prevLen - 1
        virtualizer.measure()
        if (sessionUpdated && grew && wasPinned && !inspectingEarlier && props.follow?.following()) {
          virtualizer.scrollToIndex(list.length - 1, { align: 'end' })
          pinnedToBottom = true
        }
        prevLen = list.length
        prevTotalSize = virtualizer.getTotalSize()
        prevSession = currentSession
      },
      { defer: true },
    ),
  )

  // Scroll for an initial search hit, explicit selection, layout switch or timeline reveal — never when a
  // background live update shifts its index while the user is reading elsewhere.
  createEffect(
    on(
      () => [state.selectedKey(), state.layout(), state.revealCount()] as const,
      () => {
        const index = untrack(selectedIndex)
        if (index >= 0) {
          virtualizer.scrollToIndex(index, { align: 'auto' })
        }
      },
    ),
  )

  function onScroll(): void {
    if (scroller) {
      pinnedToBottom = isAtBottom(scroller)
    }
  }

  function activate(row: VirtualRow): void {
    if (row.type === 'turn') {
      state.toggleTurn(row.group.id)
    } else if (row.type === 'lane') {
      state.toggleLane(row.laneId)
    } else if (row.entry.type === 'subagent' || row.entry.type === 'hooks') {
      state.toggleEntry(row.entry.id)
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    const list = rows()
    let next: number | undefined
    const from = anchor()
    // A hidden selection continues from its header: ArrowDown moves past it, ArrowUp lands on it.
    const hidden = from >= 0 && from !== selectedIndex()
    const step = (delta: number) => (hidden && delta < 0 ? from : moveSelection(list.length, from, delta))
    if (event.key === 'ArrowDown') {
      next = step(1)
    } else if (event.key === 'ArrowUp') {
      next = step(-1)
    } else if (event.key === 'PageDown') {
      next = step(10)
    } else if (event.key === 'PageUp') {
      next = step(-10)
    } else if (event.key === 'Home') {
      next = list.length > 0 ? 0 : -1
    } else if (event.key === 'End') {
      next = list.length - 1
    } else if (event.key === 'Enter' || event.key === ' ') {
      const row = list[selectedIndex()]
      if (row) {
        event.preventDefault()
        activate(row)
      }
      return
    }
    if (next === undefined) {
      return
    }
    event.preventDefault()
    const row = list[next]
    if (row) {
      state.setSelectedKey(row.key)
    }
  }

  const followToolbar = () => {
    const control = props.follow
    if (!control?.supported()) {
      return undefined
    }
    return {
      following: control.following(),
      error: control.error(),
      onToggle: control.toggle,
    }
  }

  return (
    <section class="flex min-w-0 flex-1 flex-col overflow-hidden" aria-label={t('ledger.label')}>
      <LedgerToolbar
        filter={state.filter()}
        onFilter={state.setFilter}
        failures={state.failures()}
        layout={state.layout()}
        onLayout={state.setLayout}
        dim={state.dim()}
        onDim={state.setDim}
        finding={finding()}
        onFind={find}
        follow={followToolbar()}
        embedded={props.embedded}
      />
      <Show when={finding()}>
        <SearchBar
          state={state}
          onClose={closeSearch}
          input={element => {
            searchInput = element
          }}
        />
      </Show>
      <div
        ref={element => {
          scroller = element
        }}
        class="relative min-h-0 flex-1 overflow-y-auto outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--selection-ring)]"
        role="listbox"
        tabindex="0"
        aria-label={t('ledger.label')}
        aria-activedescendant={activeId()}
        data-testid="ledger"
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      >
        <Show
          when={rows().length > 0}
          fallback={<p class="m-0 px-5 py-6 text-[13px] text-subtle">{t('ledger.noEvents')}</p>}
        >
          <div class="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
            <For each={virtualizer.getVirtualItems()}>
              {item => {
                const row = () => rows()[item.index]
                return (
                  <Show when={row()} keyed>
                    {current => {
                      const expanded = current.type === 'entry' ? undefined : !current.collapsed
                      const rowType = current.type === 'entry' ? current.entry.type : current.type
                      return (
                        <div
                          id={rowId(current.key)}
                          role="option"
                          aria-selected={state.selectedKey() === current.key}
                          aria-expanded={expanded}
                          data-row-type={rowType}
                          class={cx(
                            'absolute top-0 left-0 w-full cursor-default',
                            state.selectedKey() === current.key
                              ? 'bg-selection shadow-[inset_0_0_0_1px_var(--selection-ring)]'
                              : 'hover:bg-accent/60',
                          )}
                          style={{ height: `${item.size}px`, transform: `translateY(${item.start}px)` }}
                          onClick={() => {
                            state.setSelectedKey(current.key)
                            if (current.type !== 'entry') {
                              activate(current)
                            }
                          }}
                        >
                          <LedgerRowBody row={current} ctx={ctx()} number={turnNumber} state={state} />
                        </div>
                      )
                    }}
                  </Show>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    </section>
  )
}
