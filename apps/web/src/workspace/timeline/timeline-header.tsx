import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { translate as t } from "@/i18n/locale.ts";
import { TimelineLegend } from "./timeline-legend.tsx";

const BTN_CLS =
  "flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] border border-input px-2.5 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground";

export function TimelineHeader(props: {
  rangeText: string;
  hasRange: boolean;
  dragging?: boolean;
  open: boolean;
  onClearRange: () => void;
  onToggleBottlenecks: () => void;
}) {
  return (
    <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-5 pt-2">
      <div class="flex min-w-0 flex-1 items-center gap-2.5">
        <h2 class="section-label m-0 text-muted-foreground">{t("timeline.title")}</h2>
        <span
          class="truncate font-mono text-[12px] text-muted-foreground"
          aria-live={props.dragging ? "off" : "polite"}
          data-testid="timeline-range"
        >
          {props.rangeText}
        </span>
        {props.hasRange && (
          <Btn class="rounded px-1 text-[12px] text-link hover:underline" onClick={props.onClearRange}>
            {t("timeline.clear")}
          </Btn>
        )}
      </div>
      <TimelineLegend hidden={props.open} />
      <Btn class={BTN_CLS} aria-expanded={props.open} aria-controls="bottlenecks" onClick={props.onToggleBottlenecks}>
        <Icon name="bars" size={14} strokeWidth="2" />
        {t("bottlenecks.title")}
      </Btn>
    </div>
  );
}
