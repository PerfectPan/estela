import { type ReactNode, useState } from "react";
import type { SessionShape } from "@/scene/session-shape.ts";
import { cx } from "@/lib/cva.ts";
import { FIG_BTN, figBtnTone, type FigureCopy, svg } from "./shared.tsx";

export function LanesFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const [traceBranch, setTraceBranch] = useState(false);
  const x = (s: number) => 74 + s * 6.8;
  const rows = [
    { label: f.main, base: 36, list: shape.main, color: "var(--kind-request)", scale: 30, spawn: -1, laneIndex: -1 },
    ...shape.lanes.map((l, i) => ({
      label: `${f.subagent} ${i + 1}`,
      base: 78 + i * 40,
      list: l.bars,
      color: "var(--kind-subagent)",
      scale: 74,
      spawn: l.spawnStep,
      laneIndex: i
    }))
  ];
  return (
    <div className="font-mono text-[11px]">
      <div className="mb-2 flex items-center justify-end gap-1">
        <button
          type="button"
          aria-pressed={!traceBranch}
          onClick={() => setTraceBranch(false)}
          className={cx(FIG_BTN, figBtnTone(!traceBranch))}
        >
          {f.lanesAll}
        </button>
        <button
          type="button"
          aria-pressed={traceBranch}
          onClick={() => setTraceBranch(true)}
          className={cx(FIG_BTN, figBtnTone(traceBranch))}
        >
          {f.lanesTrace}
        </button>
      </div>
      {svg(
        rows.map((r) => {
          const isPrimaryBranch = r.laneIndex === 0;
          const d = r.spawn >= 0 ? `M${x(r.spawn)} 40 V${r.base - 10} H${x(r.list[0]!.step) - 4}` : undefined;
          const rowDimmed = traceBranch && r.laneIndex === 1;
          return (
            <g key={r.label}>
              <text x="0" y={r.base - 2} fill={rowDimmed ? "var(--subtle-foreground)" : "var(--muted-foreground)"}>
                {r.label}
              </text>
              <line x1="70" x2="320" y1={r.base + 0.5} y2={r.base + 0.5} stroke="var(--border)" />
              {d ? (
                <path
                  className="fig-bar"
                  d={d}
                  fill="none"
                  stroke="var(--lane-link)"
                  strokeWidth={traceBranch && isPrimaryBranch ? "1.8" : "1.1"}
                  strokeDasharray={traceBranch && isPrimaryBranch ? undefined : "2 2.5"}
                  opacity={traceBranch && !isPrimaryBranch ? 0.25 : 1}
                />
              ) : null}
              {r.list.map((b, bi) => {
                const bh = Math.min((b.tokens / shape.maxTokens) * r.scale, 28);
                const isSpawnOrigin = traceBranch && r.laneIndex === -1 && b.step === shape.lanes[0]!.spawnStep;
                const isChildFirst = traceBranch && isPrimaryBranch && bi === 0;
                const op = traceBranch && !isSpawnOrigin && !isChildFirst && !(isPrimaryBranch && bi < 3) ? 0.3 : 1;
                return (
                  <rect
                    key={b.step}
                    className="fig-bar"
                    x={x(b.step) - 2.4}
                    y={r.base - bh}
                    width={4.8}
                    height={bh}
                    rx={0.8}
                    fill={r.color}
                    opacity={op}
                  />
                );
              })}
            </g>
          );
        }),
        128
      )}
    </div>
  );
}
