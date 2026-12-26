import { createVirtualizer } from "@tanstack/solid-virtual";
import { createEffect, createMemo, createSignal, For, on, onMount, Show, untrack } from "solid-js";
import { translate as t } from "@/i18n/locale.ts";
import { cx, elRef } from "@/lib/format.ts";
import { anchorIndex, moveSelection, type VirtualRow } from "../model/ledger-view.ts";
import type { FollowControl } from "../model/load-session.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";
import { LedgerRowBody, type RowContext } from "./ledger-rows.tsx";
import { LedgerToolbar } from "./ledger-toolbar.tsx";
import { SearchBar } from "./search-bar.tsx";

const [OVERSCAN, AT_BOTTOM_PX] = [10, 24];
const DELTAS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 };
const rowId = (key: string) => `ledger-row-${key.replace(/[^\w-]/g, "_")}`;
const isAtBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_PX;
const S = {
  scroll:
    "relative min-h-0 flex-1 overflow-y-auto outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--selection-ring)]",
  sel: "bg-selection shadow-[inset_0_0_0_1px_var(--selection-ring)]"
} as const;

export function Ledger(props: { state: WorkspaceState; start: number; follow?: FollowControl; embedded?: boolean }) {
  const [scroller, searchIn] = [elRef<HTMLDivElement>(), elRef<HTMLInputElement>()];
  const s = props.state;
  const [finding, setFinding] = createSignal(false);
  const rows = s.rows;
  const offset = () => (s.model().turns[0]?.turn.promptEventId ? 1 : 0);
  const ctx = createMemo((): RowContext => ({
    model: s.model(),
    cost: s.cost(),
    turnCosts: s.turnCosts(),
    start: props.start,
    dim: s.dim(),
    turnNumber: (i, hasPrompt) => (hasPrompt || i > 0 ? i + offset() : undefined)
  }));

  const virtualizer = createVirtualizer({
    get count() {
      return rows().length;
    },
    getScrollElement: () => scroller.el ?? null,
    estimateSize: (i) => rows()[i]?.size ?? 36,
    getItemKey: (i) => rows()[i]?.key ?? i,
    overscan: OVERSCAN
  });

  const selectedIndex = createMemo(() => {
    const key = s.selectedKey();
    return key ? rows().findIndex((r) => r.key === key) : -1;
  });
  const anchor = createMemo(() => anchorIndex(rows(), s.model(), s.selectedKey()));
  const activeId = () => {
    const i = selectedIndex();
    return i >= 0 && virtualizer.getVirtualItems().some((item) => item.index === i) ? rowId(rows()[i]!.key) : undefined;
  };

  let [pinned, prevLen, prevSize, prevSess] = [false, rows().length, virtualizer.getTotalSize(), s.session()];
  onMount(() => {
    if (scroller.el) {
      pinned = isAtBottom(scroller.el);
    }
  });

  createEffect(
    on(
      rows,
      (list) => {
        const [curSess, el, sel] = [untrack(s.session), scroller.el, untrack(selectedIndex)];
        const wasPinned = el !== undefined && (pinned || prevSize - el.scrollTop - el.clientHeight <= AT_BOTTOM_PX);
        virtualizer.measure();
        if (
          curSess !== prevSess &&
          list.length > prevLen &&
          wasPinned &&
          !(sel >= 0 && sel < prevLen - 1) &&
          props.follow?.following()
        ) {
          virtualizer.scrollToIndex(list.length - 1, { align: "end" });
          pinned = true;
        }
        [prevLen, prevSize, prevSess] = [list.length, virtualizer.getTotalSize(), curSess];
      },
      { defer: true }
    )
  );

  createEffect(
    on(
      () => [s.selectedKey(), s.layout(), s.revealCount()] as const,
      () => {
        const i = untrack(selectedIndex);
        if (i >= 0) {
          virtualizer.scrollToIndex(i, { align: "auto" });
        }
      }
    )
  );

  function activate(row: VirtualRow): void {
    if (row.type === "turn") {
      s.toggleTurn(row.group.id);
    } else if (row.type === "lane") {
      s.toggleLane(row.laneId);
    } else if (row.entry.type === "subagent" || row.entry.type === "hooks") {
      s.toggleEntry(row.entry.id);
    }
  }

  function onKeyDown(e: KeyboardEvent): void {
    const list = rows();
    if (e.key === "Enter" || e.key === " ") {
      const row = list[selectedIndex()];
      if (row) {
        e.preventDefault();
        activate(row);
      }
      return;
    }
    const from = anchor();
    const hidden = from >= 0 && from !== selectedIndex();
    const next =
      e.key in DELTAS
        ? hidden && DELTAS[e.key]! < 0
          ? from
          : moveSelection(list.length, from, DELTAS[e.key]!)
        : e.key === "Home"
          ? list.length > 0
            ? 0
            : -1
          : e.key === "End"
            ? list.length - 1
            : undefined;
    if (next === undefined) {
      return;
    }
    e.preventDefault();
    if (list[next]) {
      s.select(list[next]!.selection);
    }
  }

  const onFind = () => (setFinding(true), searchIn.el?.focus(), searchIn.el?.select());
  const onClose = () => (s.search.setQuery(""), setFinding(false), scroller.el?.focus());

  return (
    <section
      class="flex min-h-[140px] min-w-0 flex-1 flex-col overflow-hidden @[760px]:min-h-0"
      aria-label={t("ledger.label")}
    >
      <LedgerToolbar state={s} finding={finding()} follow={props.follow} embedded={props.embedded} onFind={onFind} />
      <Show when={finding()}>
        <SearchBar state={s} onClose={onClose} input={searchIn.set} />
      </Show>
      <div
        ref={scroller.set}
        class={S.scroll}
        role="listbox"
        tabindex="0"
        aria-label={t("ledger.label")}
        aria-activedescendant={activeId()}
        data-testid="ledger"
        onScroll={() => scroller.el && (pinned = isAtBottom(scroller.el))}
        onKeyDown={onKeyDown}
      >
        <Show
          when={rows().length > 0}
          fallback={<p class="m-0 px-5 py-6 text-[13px] text-subtle">{t("ledger.noEvents")}</p>}
        >
          <div class="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
            <For each={virtualizer.getVirtualItems()}>
              {(item) => (
                <Show when={rows()[item.index]} keyed>
                  {(cur) => (
                    <div
                      id={rowId(cur.key)}
                      role="option"
                      aria-selected={s.selectedKey() === cur.key}
                      aria-expanded={cur.type === "entry" ? undefined : !cur.collapsed}
                      data-row-type={cur.type === "entry" ? cur.entry.type : cur.type}
                      class={cx(
                        "absolute top-0 left-0 w-full cursor-default",
                        s.selectedKey() === cur.key ? S.sel : "hover:bg-accent/60"
                      )}
                      style={{ height: `${item.size}px`, transform: `translateY(${item.start}px)` }}
                      onClick={() => (s.select(cur.selection), cur.type !== "entry" && activate(cur))}
                    >
                      <LedgerRowBody row={cur} ctx={ctx()} state={s} />
                    </div>
                  )}
                </Show>
              )}
            </For>
          </div>
        </Show>
      </div>
    </section>
  );
}
