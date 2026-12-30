import type { SessionComparison } from "@rivus/estela-kernel";
import { For } from "solid-js";
import { browserText as b } from "@/i18n/browser.ts";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { translate as t } from "@/i18n/locale.ts";
import { costBasisText, priceVersionText } from "@/lib/cost-text.ts";
import { METRIC_COLS, TABLE_CLASSES, tableHead, valueCell } from "./table-shared.tsx";

const TOTALS = [
  "usd",
  "cache",
  "input",
  "output",
  "duration",
  "speed",
  "turns",
  "requests",
  "compactions",
  "subagents",
  "failedTools"
] as const;
const PEAKS = ["input", "output", "duration", "usd"] as const;

const metricLabel = (f: keyof SessionComparison["totals"]) =>
  f === "input" || f === "output" || f === "duration" || f === "usd"
    ? t(`bottlenecks.${f}`)
    : f === "turns"
      ? b("turns")
      : f === "compactions"
        ? t("timeline.compactionsLabel")
        : f === "failedTools"
          ? c("failed")
          : c(f);

export function Metrics(props: { data: SessionComparison; section: "totals" | "peaks" }) {
  const summary = props.section === "totals";
  const title = () => c(summary ? "summary" : "peaks");
  const rows = () =>
    summary
      ? TOTALS.map((key) => ({ key, metric: props.data.totals[key] }))
      : PEAKS.map((key) => ({ key, metric: props.data.peaks[key] }));
  return (
    <section class="min-w-0">
      {tableHead(title(), priceVersionText(props.data.version), costBasisText(props.data.version))}
      <div class="overflow-x-auto">
        <table class="w-full min-w-[400px] text-right tabular-nums max-[680px]:min-w-0" aria-label={title()}>
          <thead class="bg-secondary text-[12px] text-muted-foreground">
            <tr>
              <th scope="col" class={`${TABLE_CLASSES.th} text-left`}>
                {c("metric")}
              </th>
              <th scope="col" class={TABLE_CLASSES.th}>
                A
              </th>
              <th scope="col" class={TABLE_CLASSES.th}>
                B
              </th>
              <th scope="col" data-column="delta" class={`${TABLE_CLASSES.th} bg-selection`}>
                {c("delta")}
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(row) => (
                <tr class="hover:bg-accent">
                  <th scope="row" class={`${TABLE_CLASSES.th} text-left max-[680px]:text-[12px]`}>
                    {metricLabel(row.key)}
                  </th>
                  <For each={METRIC_COLS}>
                    {(col) =>
                      valueCell(
                        row.key,
                        row.metric,
                        col,
                        summary && row.key === "duration" && col !== "delta"
                          ? () => c(props.data[col].durationBasis ?? "mixed")
                          : undefined
                      )
                    }
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <p class={TABLE_CLASSES.note}>{summary ? c("basis") : t("bottlenecks.missing")}</p>
    </section>
  );
}
