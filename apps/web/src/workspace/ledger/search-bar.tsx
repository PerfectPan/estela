import { createMemo } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { num } from "@/i18n/locale-format.ts";
import { plural, translate as t, type MessageKey } from "@/i18n/locale.ts";
import { isShortened } from "@/lib/event-text.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";

const S = {
  sBar: "flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border bg-secondary px-4 py-1.5",
  sBox: "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[7px] border border-input bg-background px-2.5 text-muted-foreground focus-within:border-ring",
  sIn: "min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-subtle",
  nav: "grid size-7 shrink-0 place-items-center rounded text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground disabled:opacity-40"
} as const;

export function SearchBar(p: { state: WorkspaceState; input: (el: HTMLInputElement) => void; onClose: () => void }) {
  const search = p.state.search;
  const shortened = createMemo(() => p.state.model().trace.events.some(isShortened));
  const total = () => search.matches().length;
  const status = () => {
    if (!search.pattern()) {
      return "";
    }
    const count = num(total());
    return search.index() < 0
      ? plural(total(), "find.countOne", "find.count", count)
      : t("find.progress", { index: num(search.index() + 1), count });
  };
  function onKey(e: KeyboardEvent): void {
    if (e.isComposing || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) {
      return;
    }
    if (e.key === "Escape") {
      p.onClose();
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      search.jump(e.shiftKey ? -1 : 1);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  const nav = (
    lbl: MessageKey,
    ks: string,
    hint: string,
    fn: () => void,
    ic: "chevronDown" | "close",
    cls?: string,
    dis?: boolean
  ) => (
    <Btn
      class={S.nav}
      aria-label={t(lbl)}
      aria-keyshortcuts={ks}
      title={`${t(lbl)} (${hint})`}
      disabled={dis}
      onClick={fn}
    >
      <Icon name={ic} size={16} class={cls} />
    </Btn>
  );
  return (
    <div role="search" aria-label={t("find.label")} class={S.sBar} on:keydown={onKey}>
      <div class="flex min-w-0 flex-[1_1_340px] items-center gap-1">
        <div class={S.sBox}>
          <Icon name="search" class="shrink-0" />
          <input
            ref={p.input}
            type="search"
            aria-label={t("find.label")}
            placeholder={t("find.label")}
            aria-describedby={shortened() ? "search-scope" : undefined}
            autocomplete="off"
            spellcheck={false}
            maxlength={4096}
            class={S.sIn}
            value={search.query()}
            onInput={(e) => search.setQuery(e.currentTarget.value)}
          />
          <span role="status" class="shrink-0 font-mono text-[11.5px]">
            {status()}
          </span>
        </div>
        {nav(
          "find.previous",
          "Shift+Enter",
          "Shift+Enter",
          () => search.jump(-1),
          "chevronDown",
          "rotate-180",
          !total()
        )}
        {nav("find.next", "Enter", "Enter", () => search.jump(1), "chevronDown", undefined, !total())}
        {nav("find.close", "Escape", "Esc", p.onClose, "close")}
      </div>
      {shortened() && (
        <span id="search-scope" class="text-[12px] text-muted-foreground">
          {t("find.shortened")}
        </span>
      )}
    </div>
  );
}
