import { createMemo, For } from "solid-js";
import { dur } from "@/i18n/locale-format.ts";
import * as tm from "../model/timeline-model.ts";
import { MONO } from "./mark-shared.tsx";

export function TimelineAxis(p: { scale: tm.TimeScale; top: number }) {
  const ticks = createMemo(() => tm.axisTicks(p.scale, Math.max(2, Math.floor((p.scale.x1 - p.scale.x0) / 96))));
  const zero = (step: number) => dur(step >= 60_000 ? 60_000 : 1000).replace(/\d+/, "0");
  return (
    <For each={ticks()}>
      {(at) => {
        const x = () => tm.xOf(p.scale, p.scale.start + at);
        const lbl = () => (at === 0 ? zero(ticks()[1] ?? 1000) : dur(at));
        return (
          <>
            <line x1={x()} y1={p.top} x2={x()} y2={p.top + 4} stroke="var(--input)" />
            <text x={x()} y={p.top + 16} text-anchor="middle" {...MONO}>
              {lbl()}
            </text>
          </>
        );
      }}
    </For>
  );
}
