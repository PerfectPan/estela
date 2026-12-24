import type { ReactNode } from "react";
import { cx } from "@/lib/cva.ts";
import { type FigureCopy, head } from "./shared.tsx";

export function CompareFigure({ f }: { f: FigureCopy }): ReactNode {
  const cls = "grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-1.5 font-mono text-[11px]";
  return (
    <div className={cls} aria-hidden="true">
      {head([f.metric, "A→B", f.change])}
      {f.compareRows.flatMap((r) =>
        [r.metric, `${r.a}→${r.b}`, r.change].map((cell, col) => {
          const c = cx("min-w-0 py-1", col > 0 && "truncate text-right", col === 1 && "text-muted-foreground");
          return (
            <div key={`${r.metric}:${col}`} className={c}>
              {cell}
            </div>
          );
        })
      )}
    </div>
  );
}
