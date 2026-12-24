import { diffContext } from "@rivus/estela-kernel";
import { createMemo, For, Show } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { translate as t } from "@/i18n/locale.ts";
import { cx, formatTokens } from "@/lib/format.ts";
import { compareChoices, compareTarget, type WorkspaceState } from "../model/workspace-state.ts";
import { CompareBody } from "./compare-body.tsx";

const chip = (on: boolean) =>
  cx(
    "rounded-[7px] border px-2.5 py-1 text-[12.5px] whitespace-nowrap",
    on ? "border-input bg-muted text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
  );
const SELECT_CLS =
  "h-7 max-w-[260px] min-w-0 rounded-[7px] border border-input bg-muted px-2 font-mono text-[12px] text-foreground";

const empty = (key: "compare.selectRequest" | "compare.noOther") => (
  <p class="m-0 text-[13px] text-subtle" data-testid="compare-empty">
    {t(key)}
  </p>
);

export function ContextCompare(props: { state: WorkspaceState; eventId: string }) {
  const model = () => props.state.model();
  const choices = createMemo(() => compareChoices(model(), props.eventId));
  const target = () => compareTarget(choices(), props.state.comparePick());
  const diff = createMemo(() => (target() ? diffContext(model().trace, target()!, props.eventId) : undefined));
  const compared = () => {
    const d = diff();
    return d?.status === "compared" ? d : undefined;
  };
  const label = (id: string) => `${t("inspector.titles.request")} #${model().ordinals.get(id) ?? "?"}`;
  return (
    <>
      {!model().requests.has(props.eventId) ? (
        empty("compare.selectRequest")
      ) : !choices().options.length ? (
        empty("compare.noOther")
      ) : (
        <div class="flex flex-col gap-[18px]" data-testid="context-compare">
          <div class="flex flex-col gap-2.5">
            <div class="flex items-center justify-between gap-3">
              <label class="section-label m-0 text-muted-foreground" for="compare-pick">
                {t("compare.with")}
              </label>
              <select
                id="compare-pick"
                class={SELECT_CLS}
                data-testid="compare-pick"
                value={target() ?? ""}
                onChange={(e) => props.state.compareWith(e.currentTarget.value)}
              >
                <For each={choices().options}>
                  {(o) => (
                    <option
                      value={o.id}
                    >{`${label(o.id)} · ${o.inputTokens !== undefined ? formatTokens(o.inputTokens) : t("compare.noCount")}`}</option>
                  )}
                </For>
              </select>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              {choices().previous && (
                <Btn
                  class={chip(target() === choices().previous)}
                  data-testid="compare-previous"
                  onClick={() => props.state.compareWith(choices().previous)}
                >
                  {t("compare.previous")}
                </Btn>
              )}
              {choices().beforeCompaction && (
                <Btn
                  class={chip(target() === choices().beforeCompaction)}
                  data-testid="compare-before-compaction"
                  onClick={() => props.state.compareWith(choices().beforeCompaction)}
                >
                  {t("compare.beforeCompaction")}
                </Btn>
              )}
              <span class="text-[12px] text-subtle">{t("compare.timelineHint")}</span>
            </div>
          </div>
          {diff()?.status === "rejected" && (
            <p class="m-0 text-[13px] text-subtle" data-testid="compare-rejected">
              {t("compare.rejected")}
            </p>
          )}
          <Show when={compared()} keyed>
            {(res) => <CompareBody result={res} selectedId={props.eventId} label={label} state={props.state} />}
          </Show>
        </div>
      )}
    </>
  );
}
