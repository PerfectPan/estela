import { For } from "solid-js";
import * as tm from "../model/timeline-model.ts";

export const L = tm.LAYOUT;
export const SANS = { class: "font-sans", "font-size": "12", fill: "var(--muted-foreground)" } as const;
export const MONO = { class: "font-mono", "font-size": "10", fill: "var(--subtle-foreground)" } as const;

export const ringEntries = (
  bars: readonly tm.Bar[],
  draw: tm.LaneDraw,
  sc: tm.TimeScale,
  gap: number,
  selId?: string,
  cmpId?: string
) => {
  const cmp = cmpId === selId ? undefined : tm.barHolding(bars, draw.bars, cmpId, sc, gap);
  const sel = tm.barHolding(bars, draw.bars, selId, sc, gap);
  return [...(cmp ? [{ cmp: true, bar: cmp }] : []), ...(sel ? [{ cmp: false, bar: sel }] : [])];
};

export const ringProps = (cmp: boolean) => ({
  fill: "none",
  stroke: cmp ? "var(--muted-foreground)" : "var(--foreground)",
  "stroke-width": cmp ? "1.25" : "1.5",
  "stroke-dasharray": cmp ? "2 2" : undefined,
  "data-testid": cmp ? "compare-ring" : undefined
});

export const failedMarks = (marks: tm.Mark[], sc: tm.TimeScale, y: number, sz = 9) => {
  const d = (ts: number) => `M${tm.xOf(sc, ts)} ${y} l${sz / 2} ${(sz / 2) * 1.55} h${-sz} z`;
  return <For each={marks}>{(m) => <path d={d(m.ts)} fill="var(--destructive)" data-marker="failed-tool" />}</For>;
};
