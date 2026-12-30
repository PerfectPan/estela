import { type ReactNode, useState } from "react";
import { compactTokens, formatExactTokens, type SessionShape } from "@/scene/session-shape.ts";
import { cx } from "@/lib/cva.ts";
import { FIG_BTN, figBtnTone, type FigureCopy, svg } from "./shared.tsx";

export function CompactionFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const [side, setSide] = useState<"after" | "before">("after");
  const x = (s: number) => 8 + (s - 12) * 15.5;
  const rx = x(shape.compaction.step);
  const slice = shape.main.filter((b) => b.step >= 12 && b.step <= 31);
  const beforeStep = Math.floor(shape.compaction.step);
  const afterStep = beforeStep + 1;
  const activeStep = side === "before" ? beforeStep : afterStep;
  const activeTokens = side === "before" ? shape.compaction.before : shape.compaction.after;
  const label = `${compactTokens(shape.compaction.before)} → ${compactTokens(shape.compaction.after)}`;
  return (
    <div className="font-mono text-[11px]">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-foreground tabular-nums">
          #{activeStep + 1} · {formatExactTokens(activeTokens)}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={side === "before"}
            onClick={() => setSide("before")}
            className={cx(FIG_BTN, figBtnTone(side === "before"))}
          >
            {f.compactionBefore}
          </button>
          <button
            type="button"
            aria-pressed={side === "after"}
            onClick={() => setSide("after")}
            className={cx(FIG_BTN, figBtnTone(side === "after"))}
          >
            {f.compactionAfter}
          </button>
        </div>
      </div>
      {svg(
        <>
          <line x1="0" x2="320" y1="112.5" y2="112.5" stroke="var(--input)" />
          {slice.map((b) => {
            const bh = (b.tokens / shape.compaction.before) * 86;
            const isSel = b.step === activeStep;
            return (
              <g key={b.step}>
                {isSel ? (
                  <rect
                    x={x(b.step) - 6.5}
                    y={112 - bh - 4}
                    width="13"
                    height={bh + 4}
                    rx="2"
                    fill="color-mix(in srgb, var(--kind-request) 18%, transparent)"
                    stroke="var(--kind-request)"
                    strokeWidth="1"
                  />
                ) : null}
                <rect
                  className="fig-bar"
                  x={x(b.step) - 4.5}
                  y={112 - bh}
                  width="9"
                  height={bh}
                  rx="1"
                  fill="var(--kind-request)"
                  opacity={isSel ? 1 : b.shadowed ? 0.34 : 0.72}
                />
              </g>
            );
          })}
          <line x1={rx} x2={rx} y1="12" y2="112" stroke="var(--muted-foreground)" strokeDasharray="3 3" />
          <rect x={rx + 6} y="4" width="84" height="18" rx="3" fill="var(--background)" stroke="var(--input)" />
          <text x={rx + 48} y="16.5" textAnchor="middle" fill="var(--foreground)">
            {label}
          </text>
        </>,
        120,
        "10.5"
      )}
    </div>
  );
}
