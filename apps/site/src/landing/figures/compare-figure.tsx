import { type ReactNode, useState } from "react";
import { cx } from "@/lib/cva.ts";
import { FIG_BTN, figBtnTone, type FigureCopy, head } from "./shared.tsx";

export function CompareFigure({ f }: { f: FigureCopy }): ReactNode {
  const [reverse, setReverse] = useState(false);
  const direction = reverse ? f.compareReverse : f.compareForward;
  return (
    <div className="font-mono text-[11px]">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <span className="truncate text-[10.5px] text-subtle">{f.compareSnapshot}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={!reverse}
            onClick={() => setReverse(false)}
            className={cx(FIG_BTN, figBtnTone(!reverse))}
          >
            {f.compareForward}
          </button>
          <button
            type="button"
            aria-pressed={reverse}
            onClick={() => setReverse(true)}
            className={cx(FIG_BTN, figBtnTone(reverse))}
          >
            {f.compareReverse}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-2">
        {head([f.metric, direction, f.change])}
        {f.compareRows.flatMap((r) => {
          const pair = reverse ? `${r.b}→${r.a}` : `${r.a}→${r.b}`;
          const delta = reverse ? r.reverseChange : r.change;
          return [r.metric, pair, delta].map((cell, col) => {
            const c = cx(
              "fig-shift min-w-0 py-1 tabular-nums",
              col > 0 && "truncate text-right",
              col === 1 && "text-muted-foreground",
              col === 2 && (reverse ? "text-kind-user" : "text-foreground")
            );
            return (
              <div key={`${r.metric}:${col}`} className={c}>
                {cell}
              </div>
            );
          });
        })}
      </div>
    </div>
  );
}
