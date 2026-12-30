import { For, Show } from "solid-js";
import { dash, fmtSpan, num, usd } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { priceVersionText } from "@/lib/cost-text.ts";
import { escapeBidi } from "@/lib/event-text.ts";
import * as fmt from "@/lib/format.ts";
import { hasLedgerRow } from "../model/ledger-model.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";
import { JumpButton, type Summary } from "./jump-button.tsx";

const PEAKS = ["usd", "input", "output", "duration"] as const;
const S = {
  peakGrid:
    "mt-2 grid grid-cols-[minmax(90px,1fr)_auto_minmax(55px,max-content)_auto] items-center gap-x-3 overflow-x-auto text-right",
  peakRow:
    "relative col-span-full grid min-h-[42px] grid-cols-subgrid items-center border-t border-border hover:bg-accent",
  peakJump: "col-span-2 grid grid-cols-subgrid text-right font-mono text-[11.5px] whitespace-nowrap"
} as const;

export function PeaksPanel(props: { state: WorkspaceState; summary: () => Summary }) {
  const unpriced = () => props.summary().requests - (props.summary().peaks.usd?.count ?? 0);
  return (
    <div class="min-w-0">
      <div class="flex flex-wrap items-center justify-between">
        <h3 class="section-label m-0">{t("bottlenecks.peaks")}</h3>
        <span class="font-mono text-[11px] text-muted-foreground">{priceVersionText(props.summary().version)}</span>
      </div>
      <Show
        when={props.summary().requests > 0}
        fallback={<p class="my-3 text-muted-foreground">{t("bottlenecks.noRequests")}</p>}
      >
        <div class={S.peakGrid}>
          <div class="col-span-full grid h-7 grid-cols-subgrid items-center text-muted-foreground">
            <span class="text-left">{t("bottlenecks.metric")}</span>
            <span>{t("bottlenecks.coverage")}</span>
            <span>{t("bottlenecks.peak")}</span>
            <span>{t("inspector.titles.request")}</span>
          </div>
          <For each={PEAKS}>
            {(k) => {
              const peak = () => props.summary().peaks[k];
              const val = (a: number) => (k === "usd" ? usd(a) : k === "duration" ? fmtSpan(a) : fmt.formatTokens(a));
              const model = () => escapeBidi(peak()?.event.payload.model ?? "");
              const ord = () => {
                const e = peak()?.event;
                return e && hasLedgerRow(props.state.model(), e) ? props.state.model().ordinals.get(e.id) : undefined;
              };
              return (
                <div class={S.peakRow}>
                  <div class="min-w-0 text-left">
                    {t(`bottlenecks.${k}`)}
                    {model() && (
                      <bdi dir="auto" class="block truncate font-mono text-[11px] text-muted-foreground">
                        {model()}
                      </bdi>
                    )}
                  </div>
                  <span class="font-mono text-[11px] text-muted-foreground">
                    {num(peak()?.count ?? 0)}/{num(props.summary().requests)}
                  </span>
                  <Show
                    when={peak()}
                    fallback={<span class="col-span-2 text-muted-foreground">{t("cost.unavailable")}</span>}
                  >
                    {(pCur) => (
                      <JumpButton
                        state={props.state}
                        event={() => pCur().event}
                        title={() => model() || t("inspector.titles.request")}
                        label={() =>
                          `${t(`bottlenecks.${k}`)} ${val(pCur().value)} ${ord() ? `#${ord()}` : dash()}${model() ? ` · ${model()}` : ""}`
                        }
                        body={() => (
                          <>
                            <span>
                              <span class="sr-only">{t(`bottlenecks.${k}`)} </span>
                              {val(pCur().value)}
                            </span>
                            <span class="text-muted-foreground">{ord() ? `#${ord()}` : dash()}</span>
                            <span aria-hidden="true" class="absolute inset-0" />
                          </>
                        )}
                        cls={S.peakJump}
                      />
                    )}
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
        {unpriced() > 0 && (
          <p class="mt-2 text-muted-foreground">
            {props.summary().peaks.usd
              ? t("cost.partial", { unpriced: num(unpriced()), total: num(props.summary().requests) })
              : t("bottlenecks.unpriced")}
          </p>
        )}
      </Show>
      {props.summary().aggregates > 0 && (
        <p class="mt-1 text-muted-foreground">
          {t("bottlenecks.aggregates", { count: num(props.summary().aggregates) })}
        </p>
      )}
    </div>
  );
}
