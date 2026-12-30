import { type ReactNode, useState } from "react";
import type { SessionShape } from "@/scene/session-shape.ts";
import { cx } from "@/lib/cva.ts";
import { bars, FIG_BTN, figBtnTone, type FigureCopy, searchBox, svg } from "./shared.tsx";

const FIND_STEPS = [6, 19, 31];

export function FindFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const [activeMatch, setActiveMatch] = useState(0);
  const x = (s: number) => 10 + s * 8.4;
  const progress = f.findProgress[activeMatch] ?? f.findProgress[0]!;
  return (
    <div className="font-mono text-[12px]">
      {searchBox(f.searchQuery, progress)}
      <div className="mt-2 flex items-center justify-end">
        <button
          type="button"
          onClick={() => setActiveMatch((prev) => (prev + 1) % FIND_STEPS.length)}
          className={cx(FIG_BTN, figBtnTone(false), "hover:bg-foreground hover:text-background")}
        >
          {f.findNext}
        </button>
      </div>
      {svg(
        <>
          <line x1="0" x2="320" y1="42.5" y2="42.5" stroke="var(--input)" />
          {bars(shape.main, x, (tok) => (tok / shape.maxTokens) * 34, 42, 4.8, 0.8, "var(--kind-request)", true)}
          {FIND_STEPS.map((s, idx) => {
            const isActive = idx === activeMatch;
            return (
              <g key={s}>
                {isActive ? (
                  <line
                    x1={x(s)}
                    x2={x(s)}
                    y1="4"
                    y2="48"
                    stroke="var(--kind-user)"
                    strokeDasharray="2 2"
                    strokeWidth="1.2"
                  />
                ) : null}
                <rect
                  className="fig-bar cursor-pointer"
                  x={x(s) - (isActive ? 4.5 : 3)}
                  y={isActive ? 47.5 : 49}
                  width={isActive ? 9 : 6}
                  height={isActive ? 9 : 6}
                  rx="1.2"
                  fill="var(--kind-user)"
                  opacity={isActive ? 1 : 0.42}
                  onClick={() => setActiveMatch(idx)}
                />
              </g>
            );
          })}
        </>,
        62,
        "10",
        "mt-1 h-auto w-full"
      )}
    </div>
  );
}
