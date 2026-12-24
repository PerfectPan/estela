import { createMemo, For } from "solid-js";
import { translate as t } from "@/i18n/locale.ts";
import { escapeBidi } from "@/lib/event-text.ts";
import * as tm from "../model/timeline-model.ts";
import { failedMarks, L, ringEntries, ringProps, SANS } from "./mark-shared.tsx";

const SUB_GAP = 5;
const subBarW = (bar: tm.Bar) => Math.min(7, 3 + bar.count);

export function SubLane(p: {
  draw: tm.LaneDraw;
  index: number;
  scale: tm.TimeScale;
  fit: (s: string, w: number) => string;
  sel?: string;
  cmp?: string;
}) {
  const y = () => L.firstLane + L.laneStep * p.index;
  const bars = createMemo(() => tm.bucketBars(p.draw.bars, p.scale, SUB_GAP));
  const rings = createMemo(() => ringEntries(bars(), p.draw, p.scale, SUB_GAP, p.sel, p.cmp));
  const unavail = () => p.draw.lane.status === "unavailable";
  const title = () => {
    const name = escapeBidi(p.draw.lane.title ?? p.draw.lane.id);
    return unavail() ? t("timeline.laneUnavailable", { title: name }) : name;
  };
  const span = () => {
    const { from, to } = p.draw;
    if (from === undefined || to === undefined) {
      return undefined;
    }
    const x0 = tm.xOf(p.scale, from);
    return { x: x0, w: Math.max(4, tm.xOf(p.scale, to) - x0) };
  };
  const spawnPath = () => `M${tm.xOf(p.scale, p.draw.spawn!.ts)} 82 V${y() - 7}`;
  return (
    <g data-lane={p.draw.lane.id}>
      <text x={L.labelX} y={y() + 4} {...SANS}>
        <title>{unavail() ? `${title()}\n${t("timeline.laneUnavailableNote")}` : title()}</title>
        {p.fit(title(), p.scale.x0 - L.labelX - 12)}
      </text>
      <line x1={p.scale.x0} y1={y()} x2={p.scale.x1} y2={y()} stroke="var(--border)" />
      {span() && (
        <rect
          x={span()!.x}
          y={y() - 7}
          width={span()!.w}
          height="14"
          rx="3"
          fill="var(--kind-subagent)"
          fill-opacity="0.22"
        />
      )}
      <For each={bars()}>
        {(b) => (
          <rect
            x={b.x}
            y={y() - 4}
            width={subBarW(b)}
            height="8"
            rx="2"
            fill="var(--kind-subagent)"
            data-marker="subagent-request"
          />
        )}
      </For>
      <For each={rings()}>
        {({ cmp, bar }) => (
          <rect x={bar.x - 2.5} y={y() - 6.5} width={subBarW(bar) + 5} height={13} rx={3} {...ringProps(cmp)} />
        )}
      </For>
      {p.draw.spawn && <path d={spawnPath()} stroke="var(--kind-subagent)" stroke-width="1" stroke-dasharray="2 3" />}
      {failedMarks(p.draw.failed, p.scale, y() - 13, 7)}
    </g>
  );
}
