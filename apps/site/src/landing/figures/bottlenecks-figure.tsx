import type { ReactNode } from "react";
import { cx } from "@/lib/cva.ts";
import { type FigureCopy, head } from "./shared.tsx";

export function BottlenecksFigure({ f }: { f: FigureCopy }): ReactNode {
  const first = f.toolRows[0]?.tool;
  const cls = "grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-1.5 font-mono text-[11px]";
  return (
    <div className={cls} aria-hidden="true">
      <p className="col-span-4 text-muted-foreground">{f.toolCalls}</p>
      {head(["", f.calls, f.failedCalls, f.totalTime])}
      {f.toolRows.flatMap((r) =>
        [r.tool, r.calls, r.failed, r.time].map((cell, col) => {
          const c = cx(
            "truncate py-1",
            col > 0 && "text-right text-muted-foreground",
            col === 0 && r.tool === first && "rounded-[3px] bg-accent text-foreground",
            col === 2 && r.failed !== "0" && "text-destructive"
          );
          return (
            <div key={`${r.tool}:${col}`} className={c}>
              {cell}
            </div>
          );
        })
      )}
    </div>
  );
}
