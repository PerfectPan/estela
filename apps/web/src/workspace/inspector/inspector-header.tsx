import { For } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { KindSquare } from "@/components/kind-square.tsx";
import { translate as t } from "@/i18n/locale.ts";
import { costBasisText } from "@/lib/cost-text.ts";
import * as fmt from "@/lib/format.ts";
import type { Entry, RowKind } from "@/workspace/model/ledger-model.ts";
import { INSPECTOR_TABS, type InspectorTab } from "../model/workspace-state.ts";

export const inspectorTabId = (id: InspectorTab) => `inspector-tab-${id}`;
export const inspectorPanelId = (id: InspectorTab) => `inspector-panel-${id}`;
export const entryKind = (e: Entry): RowKind => (e.type === "event" ? e.kind : e.type === "hooks" ? "hook" : e.type);

const S = {
  close: "grid size-6 place-items-center rounded text-subtle hover:bg-accent hover:text-foreground",
  meta: "flex flex-wrap gap-x-3.5 gap-y-1 font-mono text-[11.5px] text-muted-foreground",
  cost: "m-0 flex flex-wrap gap-x-3.5 gap-y-1 font-mono text-[11.5px] text-subtle",
  tabOn: "font-medium text-foreground shadow-[inset_0_-2px_0_var(--foreground)]",
  tabOff: "text-muted-foreground hover:text-foreground"
} as const;

export function InspectorHeader(props: {
  entry: Entry;
  title: string;
  meta: readonly string[];
  costLine: readonly string[] | undefined;
  costVersion: string;
  tab: InspectorTab;
  tablistRef: (el: HTMLDivElement) => void;
  onTabKey: (e: KeyboardEvent) => void;
  onSelectTab: (id: InspectorTab) => void;
  onClose: () => void;
}) {
  return (
    <div class="flex flex-col gap-3 px-4 pt-3.5 @[760px]:px-[22px] @[760px]:pt-[18px]">
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-[9px]">
          <KindSquare kind={entryKind(props.entry)} size="title" />
          <h2 class="m-0 truncate text-[16px] font-semibold tracking-[-0.01em]">{props.title}</h2>
        </div>
        <Btn class={S.close} aria-label={t("inspector.close")} onClick={props.onClose}>
          <Icon name="close" size={16} />
        </Btn>
      </div>
      {props.meta.length > 0 && (
        <div class={S.meta}>
          <For each={props.meta}>{(item) => <span>{item}</span>}</For>
        </div>
      )}
      {props.costLine && (
        <p class={S.cost} title={costBasisText(props.costVersion)} data-testid="request-cost">
          <For each={props.costLine}>{(item) => <span class="whitespace-nowrap">{item}</span>}</For>
        </p>
      )}
      <div
        ref={props.tablistRef}
        class="flex gap-[18px] overflow-x-auto border-b border-border text-[13px]"
        role="tablist"
        aria-label={t("inspector.label")}
        onKeyDown={props.onTabKey}
      >
        <For each={INSPECTOR_TABS}>
          {(id) => (
            <Btn
              role="tab"
              id={inspectorTabId(id)}
              aria-controls={inspectorPanelId(id)}
              aria-selected={props.tab === id}
              tabindex={props.tab === id ? 0 : -1}
              class={fmt.cx("pt-2 pb-2.5 whitespace-nowrap", props.tab === id ? S.tabOn : S.tabOff)}
              onClick={() => props.onSelectTab(id)}
            >
              {t(`inspector.${id}`)}
            </Btn>
          )}
        </For>
      </div>
    </div>
  );
}
