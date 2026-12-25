import type { ReactNode } from "react";
import type { SessionShape } from "@/scene/session-shape.ts";
import { bars, type FigureCopy, svg } from "./shared.tsx";

export function LanesFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const x = (s: number) => 74 + s * 6.8;
  const rows = [
    { label: f.main, base: 40, list: shape.main, color: "var(--kind-request)", scale: 34, spawn: -1 },
    ...shape.lanes.map((l, i) => ({
      label: `${f.subagent} ${i + 1}`,
      base: 84 + i * 42,
      list: l.bars,
      color: "var(--kind-subagent)",
      scale: 80,
      spawn: l.spawnStep
    }))
  ];
  return svg(
    rows.map((r) => {
      const d = r.spawn >= 0 ? `M${x(r.spawn)} 44 V${r.base - 12} H${x(r.list[0]!.step) - 4}` : undefined;
      return (
        <g key={r.label}>
          <text x="0" y={r.base - 2} fill="var(--muted-foreground)">
            {r.label}
          </text>
          <line x1="70" x2="320" y1={r.base + 0.5} y2={r.base + 0.5} stroke="var(--border)" />
          {d ? <path d={d} fill="none" stroke="var(--lane-link)" strokeDasharray="2 2.5" /> : null}
          {bars(r.list, x, (tok) => Math.min((tok / shape.maxTokens) * r.scale, 32), r.base, 4.8, 0.8, r.color)}
        </g>
      );
    })
  );
}
