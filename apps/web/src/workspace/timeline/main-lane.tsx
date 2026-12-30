import { createMemo, For } from "solid-js";
import { translate as t } from "@/i18n/locale.ts";
import { formatTokens } from "@/lib/format.ts";
import * as tm from "../model/timeline-model.ts";
import { failedMarks, L, MONO, ringEntries, ringProps, SANS } from "./mark-shared.tsx";

const MAIN_GAP = tm.MAIN_GAP;
const mainBarH = (tokens: number, top: number) => (top > 0 ? Math.max(1, (tokens / top) * L.barMax) : 0);

export function MainLane(p: { draw: tm.LaneDraw; scale: tm.TimeScale; top: number; sel?: string; cmp?: string }) {
  const bars = createMemo(() => tm.bucketBars(p.draw.bars, p.scale, MAIN_GAP));
  const tools = createMemo(() => tm.bucketBars(p.draw.tools, p.scale, 4));
  const grid = createMemo(() => tm.tokenGrid(p.top));
  const rings = createMemo(() => ringEntries(bars(), p.draw, p.scale, MAIN_GAP, p.sel, p.cmp));
  const x = (ts: number) => tm.xOf(p.scale, ts);
  const rH = (b: { tokens?: number }) => (b.tokens !== undefined && p.top > 0 ? mainBarH(b.tokens, p.top) : 10);
  const reqProps = (bar: tm.Bar) => {
    const h = bar.tokens !== undefined && p.top > 0 ? mainBarH(bar.tokens, p.top) : undefined;
    return h !== undefined
      ? { y: L.baseline - h, height: h, fill: "var(--kind-request)", "data-marker": "request" }
      : {
          y: L.baseline - 10,
          height: 10,
          fill: "none",
          stroke: "var(--kind-request)",
          "stroke-width": "1",
          "data-hollow": "true"
        };
  };
  return (
    <g>
      <text x={L.labelX} y="44" {...SANS}>
        {t("timeline.mainAgent")}
      </text>
      <text x={L.labelX} y="60" {...MONO}>
        {t("timeline.contextTokens")}
      </text>
      <For each={grid()}>
        {(v) => {
          const y = () => L.baseline - mainBarH(v, p.top);
          return (
            <>
              <line x1={p.scale.x0} y1={y()} x2={p.scale.x1} y2={y()} stroke="var(--border)" stroke-dasharray="2 4" />
              <text x={p.scale.x0 - 8} y={y() + 3} text-anchor="end" {...MONO} font-size="9.5">
                {formatTokens(v)}
              </text>
            </>
          );
        }}
      </For>
      <line x1={p.scale.x0} y1={L.baseline} x2={p.scale.x1} y2={L.baseline} stroke="var(--input)" />
      <For each={bars()}>{(b) => <rect x={b.x - 1.5} width="3" rx="1" {...reqProps(b)} />}</For>
      <For each={tools()}>
        {(b) => (
          <rect x={b.x - 1.5} y={L.toolY} width={Math.min(6, 2 + b.count)} height="4" rx="1" fill="var(--kind-tool)" />
        )}
      </For>
      <For each={p.draw.prompts}>
        {(m) => <circle cx={x(m.ts)} cy={L.promptY} r="4" fill="var(--kind-user)" data-marker="prompt" />}
      </For>
      {failedMarks(p.draw.failed, p.scale, L.failedY)}
      <For each={rings()}>
        {({ cmp, bar }) => (
          <rect
            x={bar.x - 4}
            y={L.baseline - rH(bar) - 2.5}
            width={8}
            height={rH(bar) + 5.5}
            rx={2}
            {...ringProps(cmp)}
          />
        )}
      </For>
    </g>
  );
}
