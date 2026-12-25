import type { SessionComparison } from "@rivus/estela-kernel";
import { createMemo, For } from "solid-js";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { num, numOpt } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { TABLE_CLASSES, tableHead } from "./table-shared.tsx";

type ContextSeries = SessionComparison["a"]["context"];
const [MAX_BARS, CHART_W, CHART_H] = [120, 360, 48];
const SERIES_CLS =
  "context-series grid grid-cols-[16px_minmax(0,1fr)_132px] items-center gap-3 py-1.5 text-[12px] break-words max-[680px]:grid-cols-[12px_minmax(0,1fr)_100px] max-[680px]:gap-[7px]";

/** @internal */
export function chartData(a: ContextSeries, b: ContextSeries) {
  const length = Math.max(a.input.length, b.input.length);
  const step = Math.max(1, Math.ceil(length / MAX_BARS));
  let peak = 0;
  const series = ({ input, compactions }: ContextSeries) => {
    const bars: { from: number; to: number; value: number | undefined }[] = [];
    for (let i = 0; i < input.length; i += step) {
      const end = Math.min(input.length, i + step);
      let value: number | undefined;
      for (let at = i; at < end; at++) {
        const s = input[at];
        if (s !== undefined && (value === undefined || s > value)) {
          value = s;
          peak = Math.max(peak, value);
        }
      }
      bars.push({ from: i + 1, to: end, value });
    }
    return {
      bars,
      markers: [...new Set(compactions.map((pos) => Math.round(pos / step)))],
      first: input[0],
      last: input.at(-1)
    };
  };
  return { rows: [series(a), series(b)], step, peak, slots: Math.max(1, Math.ceil(length / step)) };
}

export function ContextChart(props: { a: ContextSeries; b: ContextSeries }) {
  const chart = createMemo(() => chartData(props.a, props.b));
  const slot = () => CHART_W / chart().slots;
  const width = () => Math.min(18, slot() * 0.75);
  return (
    <section class="mb-[22px]">
      {tableHead(c("context"), c("endpoints"))}
      <For each={chart().rows}>
        {(row, i) => (
          <div class={SERIES_CLS}>
            <strong>{i() === 0 ? "A" : "B"}</strong>
            {row.bars.length ? (
              <svg
                class="h-[52px] w-full"
                viewBox={`-1 -1 ${CHART_W + 2} ${CHART_H + 3}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={c("context")}
              >
                <path d={`M0 ${CHART_H}h${slot() * row.bars.length}`} stroke="var(--input)" />
                <For each={row.bars}>
                  {(bar, pos) => {
                    const h =
                      bar.value === undefined ? 0 : Math.max(1, (bar.value / Math.max(chart().peak, 1)) * CHART_H);
                    const lbl = () =>
                      bar.from === bar.to
                        ? c("amount", { index: num(bar.from) })
                        : c("range", { from: num(bar.from), to: num(bar.to) });
                    return (
                      <rect
                        x={(pos() + 0.5) * slot() - width() / 2}
                        y={h ? CHART_H - h : 0}
                        width={width()}
                        height={h || CHART_H}
                        rx="1"
                        fill={h ? "var(--kind-request)" : "transparent"}
                        stroke={h ? "none" : "var(--input)"}
                      >
                        <title>
                          {lbl()} · {numOpt(bar.value)}
                        </title>
                      </rect>
                    );
                  }}
                </For>
                <For each={row.markers}>
                  {(pos) => (
                    <path d={`M${pos * slot()} 0v${CHART_H}`} stroke="var(--muted-foreground)" stroke-dasharray="3 3" />
                  )}
                </For>
              </svg>
            ) : (
              <span>{t("bottlenecks.noRequests")}</span>
            )}
            <span class="text-right font-mono">
              {numOpt(row.first)} → {numOpt(row.last)}
            </span>
          </div>
        )}
      </For>
      <p class={TABLE_CLASSES.note}>
        {c("scale")} {chart().step > 1 && c("grouped", { count: num(chart().step) })}
      </p>
    </section>
  );
}
