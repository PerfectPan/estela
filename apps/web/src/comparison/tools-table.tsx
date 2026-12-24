import type { SessionComparison } from "@rivus/estela-kernel";
import { createSignal, For } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { escapeBidi } from "@/lib/event-text.ts";
import { ACTION_BUTTON } from "./session-picker.tsx";
import { METRIC_COLS, TABLE_CLASSES, tableHead, valueCell } from "./table-shared.tsx";

const TOOL_COLS = ["calls", "paired", "failures", "failureRate", "elapsed", "bytes"] as const;
const TOOL_PAGE = 20;

export function Tools(props: { data: SessionComparison }) {
  const [limit, setLimit] = createSignal(TOOL_PAGE);
  const more = () => props.data.tools.length - limit();
  const shortened = () =>
    props.data.tools.some(
      (x) =>
        (x.bytes.a.status === "partial" && x.bytes.a.shortened) ||
        (x.bytes.b.status === "partial" && x.bytes.b.shortened)
    );
  return (
    <section>
      {tableHead(t("bottlenecks.tools"), c("scope"))}
      {props.data.tools.length === 0 ? (
        <p class={TABLE_CLASSES.note}>{t("bottlenecks.empty")}</p>
      ) : (
        <>
          <p class={TABLE_CLASSES.note}>{c("toolNote")}</p>
          {shortened() && <p class={TABLE_CLASSES.note}>{c("shortened")}</p>}
          <div class="overflow-x-auto">
            <table class="my-2.5 w-full min-w-[760px] text-right tabular-nums" aria-label={t("bottlenecks.tools")}>
              <thead class="bg-secondary text-[12px] text-muted-foreground">
                <tr>
                  <th scope="col" class={`${TABLE_CLASSES.tth} text-left`}>
                    {t("inspector.titles.tool")}
                  </th>
                  <th scope="col" class={TABLE_CLASSES.tth}>
                    {t("common.session")}
                  </th>
                  <For each={TOOL_COLS}>
                    {(k) => (
                      <th scope="col" class={TABLE_CLASSES.tth}>
                        {k === "failureRate" ? c("failureRate") : t(`bottlenecks.${k === "elapsed" ? "total" : k}`)}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <For each={props.data.tools.slice(0, limit())}>
                {(tool) => (
                  <tbody>
                    <For each={METRIC_COLS}>
                      {(row) => (
                        <tr class={row === "delta" ? "bg-selection hover:bg-accent" : "hover:bg-accent"}>
                          {row === "a" && (
                            <th scope="rowgroup" rowSpan={3} class={TABLE_CLASSES.toolName}>
                              <bdi dir="auto">
                                {tool.name === undefined ? t("bottlenecks.unnamed") : escapeBidi(tool.name)}
                              </bdi>
                            </th>
                          )}
                          <th scope="row" class={`${TABLE_CLASSES.tth} w-[10%] text-right text-muted-foreground`}>
                            {row === "delta" ? c("delta") : row.toUpperCase()}
                          </th>
                          <For each={TOOL_COLS}>{(k) => valueCell(k, tool[k], row, undefined, true)}</For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                )}
              </For>
            </table>
          </div>
          {more() > 0 && (
            <Btn class={ACTION_BUTTON} onClick={() => setLimit((n) => n + TOOL_PAGE)}>
              {t("bottlenecks.more", { count: num(more()) })}
            </Btn>
          )}
        </>
      )}
    </section>
  );
}
