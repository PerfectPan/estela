import { projectBottlenecks, type ToolBreakdown } from "@rivus/estela-kernel";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";
import { PeaksPanel } from "./peaks-panel.tsx";
import { ToolRow } from "./tool-row.tsx";

const COL_KEYS = ["calls", "paired", "failures", "timed", "total", "average", "slowest", "bytes", "largest"] as const;
type Col = (typeof COL_KEYS)[number];

const cols = {
  calls: (x) => x.calls,
  paired: (x) => x.paired,
  failures: (x) => (x.status === "paired" ? x.failures.count : undefined),
  timed: (x) => (x.status === "paired" ? x.timing?.count : undefined),
  total: (x) => (x.status === "paired" ? x.timing?.totalMs : undefined),
  average: (x) => (x.status === "paired" ? x.timing?.averageMs : undefined),
  slowest: (x) => (x.status === "paired" ? x.timing?.maxMs : undefined),
  bytes: (x) => (x.status === "paired" ? x.output?.bytes : undefined),
  largest: (x) => (x.status === "paired" ? x.output?.largestBytes : undefined)
} satisfies Record<Col, (tool: ToolBreakdown) => number | undefined>;

const PAGE = 25;

const S = {
  sec: "mt-2 grid min-h-0 gap-4 overflow-auto border-t border-border bg-secondary px-5 py-3 text-[12px] @min-[1240px]:grid-cols-[minmax(0,1fr)_360px] @min-[1240px]:gap-6",
  sortBtn: "inline-flex h-7 cursor-pointer items-center justify-end gap-1 hover:text-foreground"
} as const;

export function Bottlenecks(props: { state: WorkspaceState }) {
  const s = props.state;
  const summary = createMemo(() => projectBottlenecks(s.model().trace, s.cost(), s.model().results));
  const [col, setCol] = createSignal<Col>("calls");
  const [asc, setAsc] = createSignal(false);
  const [limit, setLimit] = createSignal(PAGE);

  const sorted = createMemo(() => {
    const [val, dir] = [cols[col()], asc() ? 1 : -1];
    return [...summary().tools.entries()].sort(([, a], [, b]) => {
      const [l, r] = [val(a), val(b)];
      return l === undefined || r === undefined ? Number(l === undefined) - Number(r === undefined) : (l - r) * dir;
    });
  });
  const highest = createMemo(() => {
    const val = cols[col()];
    const top = asc() ? sorted().findLast(([, tool]) => val(tool) !== undefined) : sorted()[0];
    return top && val(top[1]);
  });
  const rel = (tool: ToolBreakdown) => {
    const [max, amt] = [highest(), cols[col()](tool)];
    return max && amt !== undefined ? amt / max : 0;
  };
  const shortened = () => [...summary().tools.values()].some((x) => x.status === "paired" && x.output?.shortened);
  const sortedNames = createMemo(() =>
    sorted()
      .slice(0, limit())
      .map(([name]) => name)
  );

  return (
    <section id="bottlenecks" aria-label={t("bottlenecks.title")} class={S.sec}>
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 class="section-label m-0">{t("bottlenecks.tools")}</h3>
          <span class="text-muted-foreground">{t("bottlenecks.scope")}</span>
          <span class="ml-auto text-muted-foreground">{t("bottlenecks.missing")}</span>
        </div>
        <Show
          when={summary().tools.size > 0}
          fallback={<p class="my-3 text-muted-foreground">{t("bottlenecks.empty")}</p>}
        >
          <div class="mt-2 max-h-[198px] overflow-auto">
            <table
              class="w-full border-separate text-right whitespace-nowrap [border-spacing:0]"
              aria-label={t("bottlenecks.tools")}
            >
              <thead class="sticky top-0 z-10 bg-secondary text-muted-foreground">
                <tr>
                  <th scope="col" class="sticky left-0 bg-secondary pr-2 text-left font-medium">
                    {t("timeline.legendTool")}
                  </th>
                  <For each={COL_KEYS}>
                    {(k) => (
                      <th
                        scope="col"
                        class="px-2 font-medium"
                        aria-sort={col() === k ? (asc() ? "ascending" : "descending") : undefined}
                      >
                        <Btn
                          class={S.sortBtn}
                          classList={{ "text-foreground": col() === k }}
                          onClick={() => (setAsc(k === col() && !asc()), setCol(k))}
                        >
                          {t(`bottlenecks.${k}`)}
                          {col() === k && <Icon name="chevronDown" size={12} class={asc() ? "rotate-180" : ""} />}
                        </Btn>
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <For each={sortedNames()}>
                  {(name) => <ToolRow state={s} summary={summary} rawName={name} rel={rel} />}
                </For>
              </tbody>
            </table>
            {limit() < summary().tools.size && (
              <Btn class="sticky left-0 py-2 text-link hover:underline" onClick={() => setLimit((n) => n + PAGE)}>
                {t("bottlenecks.more", { count: num(summary().tools.size - limit()) })}
              </Btn>
            )}
          </div>
          <p class="mt-2 leading-relaxed text-muted-foreground">
            {t("bottlenecks.basis")}
            {shortened() && ` ${t("bottlenecks.capped")}`}
          </p>
        </Show>
        {summary().unpairedResults > 0 && (
          <p class="mt-1 text-muted-foreground">
            {t("bottlenecks.unmatched", {
              count: num(summary().unpairedResults),
              failed: num(summary().unpairedFailures)
            })}
          </p>
        )}
      </div>
      <PeaksPanel state={s} summary={summary} />
    </section>
  );
}
