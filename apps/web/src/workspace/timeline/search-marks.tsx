import { createMemo } from "solid-js";
import { translate as t } from "@/i18n/locale.ts";
import * as tm from "../model/timeline-model.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";
import { L, SANS } from "./mark-shared.tsx";

export function SearchMarks(p: { search: WorkspaceState["search"]; scale: tm.TimeScale; top: number }) {
  const ticks = createMemo(() => {
    const cols = new Set<number>();
    for (const { event } of p.search.matches()) {
      if (event.ts > 0) {
        cols.add(Math.round(tm.xOf(p.scale, event.ts)));
      }
    }
    return Array.from(cols, (x) => `M${x} -3v6`).join("");
  });
  const cur = () => {
    const hit = p.search.current();
    return hit && hit.event.ts > 0 ? hit.event : undefined;
  };
  const cx = () => tm.xOf(p.scale, cur()!.ts);
  return (
    <g transform={`translate(0 ${p.top + 8})`} pointer-events="none" aria-hidden="true">
      <text x={L.labelX} y="4" {...SANS}>
        {t("find.matches")}
      </text>
      <path d={ticks()} stroke="var(--muted-foreground)" stroke-width="1.5" data-marker="search" />
      {cur() && (
        <circle
          cx={cx()}
          cy="0"
          r="4"
          fill="var(--kind-request)"
          stroke="var(--background)"
          stroke-width="1.5"
          data-marker="search-current"
        />
      )}
    </g>
  );
}
