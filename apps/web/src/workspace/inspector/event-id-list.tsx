import type { JSX } from "solid-js";
import { createSignal, For } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { countText, num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { rowLine } from "@/lib/event-text.ts";
import { cx, formatTokens } from "@/lib/format.ts";
import type { LedgerModel } from "../model/ledger-model.ts";

const MAX_ITEMS = 300;
const LINK_CLS = "flex items-center gap-1.5 self-start text-[12.5px] text-link hover:underline";

export function EventIdList(p: {
  title: string;
  ids: readonly string[];
  empty: string;
  preview?: number;
  struck?: boolean;
  testId?: string;
  listTestId?: string;
  countTestId?: string;
  showAllLabel: (count: string) => string;
  extraExpanded?: () => JSX.Element;
  hasExtra?: boolean;
  model: LedgerModel;
  onSelectEvent: (id: string) => void;
}) {
  const [all, setAll] = createSignal(false);
  const preview = () => p.preview ?? 4;
  const shown = () => p.ids.slice(0, all() ? MAX_ITEMS : preview());
  const rowTextOf = (id: string) => {
    const e = p.model.byId.get(id);
    if (!e) {
      return id;
    }
    if (e.kind !== "compaction") {
      return rowLine(e);
    }
    const { preTokens: pre, postTokens: post } = e.payload;
    return pre !== undefined && post !== undefined
      ? `${t("inspector.titles.compaction")} · ${formatTokens(pre)} → ${formatTokens(post)}`
      : t("inspector.titles.compaction");
  };
  return (
    <div class="flex flex-col gap-2" data-testid={p.testId} data-count={p.testId ? p.ids.length : undefined}>
      <div class="flex items-baseline justify-between">
        <h3 class="section-label m-0 text-muted-foreground">{p.title}</h3>
        <span class="font-mono text-[12px] text-muted-foreground" data-testid={p.countTestId}>
          {countText(p.ids.length, "inspector.droppedCountOne", "inspector.droppedCount")}
        </span>
      </div>
      {p.ids.length === 0 ? (
        <p class="m-0 text-[12.5px] text-subtle">{p.empty}</p>
      ) : (
        <>
          <ul class="m-0 flex list-none flex-col p-0" data-testid={p.listTestId}>
            <For each={shown()}>
              {(id) => (
                <li>
                  <Btn
                    class="flex h-[26px] w-full min-w-0 items-center gap-2.5 text-left"
                    onClick={() => p.onSelectEvent(id)}
                  >
                    <span class="w-[34px] shrink-0 font-mono text-[11px] text-subtle">
                      {p.model.ordinals.get(id) ? `#${p.model.ordinals.get(id)}` : ""}
                    </span>
                    <span
                      class={cx(
                        "min-w-0 truncate text-[12.5px] [unicode-bidi:isolate]",
                        p.struck ? "text-subtle line-through decoration-hatch-edge" : "text-foreground"
                      )}
                      dir="auto"
                    >
                      {rowTextOf(id)}
                    </span>
                  </Btn>
                </li>
              )}
            </For>
          </ul>
          {all() && p.ids.length > MAX_ITEMS && (
            <span class="text-[12px] text-subtle">
              {t("inspector.andMore", { count: num(p.ids.length - MAX_ITEMS) })}
            </span>
          )}
          {all() && p.extraExpanded?.()}
          {(p.ids.length > preview() || p.hasExtra) && (
            <Btn class={LINK_CLS} onClick={() => setAll(!all())}>
              {all() ? t("inspector.showFewer") : p.showAllLabel(num(p.ids.length))}
              {!all() && <Icon name="arrowRight" size={13} />}
            </Btn>
          )}
        </>
      )}
    </div>
  );
}
