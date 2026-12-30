import { type ReactNode, useState } from "react";
import { cx } from "@/lib/cva.ts";
import { FIG_BTN, figBtnTone, type FigureCopy, head } from "./shared.tsx";

export function BottlenecksFigure({ f }: { f: FigureCopy }): ReactNode {
  const [sortBy, setSortBy] = useState<"calls" | "failed">("calls");
  const rows = sortBy === "calls" ? f.toolRows : [...f.toolRows].sort((a, b) => b.failedCount - a.failedCount);
  const topTool = rows[0]?.tool;
  return (
    <div className="font-mono text-[11px]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-muted-foreground">{f.toolCalls}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={sortBy === "calls"}
            onClick={() => setSortBy("calls")}
            className={cx(FIG_BTN, figBtnTone(sortBy === "calls"))}
          >
            {f.calls}
          </button>
          <button
            type="button"
            aria-pressed={sortBy === "failed"}
            onClick={() => setSortBy("failed")}
            className={cx(FIG_BTN, figBtnTone(sortBy === "failed"))}
          >
            {f.failedCalls}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-2">
        {head(["", f.calls, f.failedCalls, f.totalTime])}
        {rows.flatMap((r) =>
          [r.tool, r.calls, r.failed, r.time].map((cell, col) => {
            const c = cx(
              "fig-shift truncate py-1 tabular-nums",
              col > 0 && "text-right text-muted-foreground",
              col === 0 && r.tool === topTool && "rounded-[3px] bg-accent px-1 text-foreground",
              col === 0 && r.tool !== topTool && "px-1 text-foreground",
              col === 2 && r.failedCount > 0 && "text-destructive",
              sortBy === "calls" && col === 1 && "font-medium text-foreground",
              sortBy === "failed" && col === 2 && r.failedCount > 0 && "font-medium"
            );
            return (
              <div key={`${r.tool}:${col}`} className={c}>
                {cell}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
