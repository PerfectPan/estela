import type { JSX } from "solid-js";
import { translate as t } from "@/i18n/locale.ts";

const LEGEND_CLS =
  "order-last m-0 flex w-full shrink-0 list-none flex-wrap items-center gap-x-4 p-0 text-[12px] text-muted-foreground @min-[1080px]:order-none @min-[1080px]:w-auto";

const legendItem = (mark: JSX.Element, label: string) => (
  <li class="flex items-center gap-1.5 whitespace-nowrap">
    <span class="flex items-center" aria-hidden="true">
      {mark}
    </span>
    <span>{label}</span>
  </li>
);

export function TimelineLegend(props: { hidden: boolean }) {
  return (
    <ul hidden={props.hidden} class={LEGEND_CLS}>
      {legendItem(<span class="size-2.5 rounded-[2px] bg-kind-request" />, t("timeline.legendRequest"))}
      {legendItem(<span class="size-2.5 rounded-full bg-kind-user" />, t("timeline.legendPrompt"))}
      {legendItem(<span class="size-2.5 rounded-[2px] bg-kind-tool" />, t("timeline.legendTool"))}
      {legendItem(<span class="size-2.5 rounded-[2px] bg-kind-subagent" />, t("timeline.legendSubagent"))}
      {legendItem(
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M5 1 L9.5 9 H0.5 Z" fill="var(--destructive)" />
        </svg>,
        t("timeline.legendFailed")
      )}
      {legendItem(
        <span class="h-3 w-0 border-l-[1.5px] border-dashed border-foreground" />,
        t("timeline.legendCompaction")
      )}
    </ul>
  );
}
