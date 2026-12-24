import type { ReactNode } from "react";
import { compactTokens, type SessionShape } from "@/scene/session-shape.ts";
import { bars, svg } from "./shared.tsx";

export function CompactionFigure({ shape }: { shape: SessionShape }): ReactNode {
  const x = (s: number) => 8 + (s - 12) * 15.5;
  const rx = x(shape.compaction.step);
  const slice = shape.main.filter((b) => b.step >= 12 && b.step <= 31);
  const label = `${compactTokens(shape.compaction.before)} → ${compactTokens(shape.compaction.after)}`;
  return svg(
    <>
      <line x1="0" x2="320" y1="130.5" y2="130.5" stroke="var(--input)" />
      {bars(slice, x, (tok) => (tok / shape.compaction.before) * 100, 130, 9, 1, "var(--kind-request)", true)}
      <line x1={rx} x2={rx} y1="14" y2="130" stroke="var(--muted-foreground)" strokeDasharray="3 3" />
      <rect x={rx + 6} y="6" width="78" height="18" rx="3" fill="var(--background)" stroke="var(--input)" />
      <text x={rx + 45} y="18.5" textAnchor="middle" fill="var(--foreground)">
        {label}
      </text>
    </>,
    140,
    "10.5"
  );
}
