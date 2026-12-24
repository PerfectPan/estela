import type { ReactNode } from "react";
import type { SessionShape } from "@/scene/session-shape.ts";
import { bars, type FigureCopy, searchBox, svg } from "./shared.tsx";

const FIND_STEPS = [6, 19, 31];

export function FindFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const x = (s: number) => 10 + s * 8.4;
  const dots = FIND_STEPS.map((s) => (
    <rect key={s} x={x(s) - 3} y="49" width="6" height="6" rx="1" fill="var(--kind-user)" />
  ));
  return (
    <div className="font-mono text-[12px]" aria-hidden="true">
      {searchBox(f.searchQuery, f.findProgress)}
      {svg(
        <>
          <line x1="0" x2="320" y1="42.5" y2="42.5" stroke="var(--input)" />
          {bars(shape.main, x, (tok) => (tok / shape.maxTokens) * 34, 42, 4.8, 0.8, "var(--kind-request)", true)}
          {dots}
        </>,
        66,
        "10",
        "mt-2 h-auto w-full"
      )}
    </div>
  );
}
