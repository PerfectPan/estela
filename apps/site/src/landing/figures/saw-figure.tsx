import { type ReactNode, useState } from "react";
import { cx } from "@/lib/cva.ts";
import { FIG_BTN, figBtnTone, type FigureCopy } from "./shared.tsx";

export function SawFigure({ f }: { f: FigureCopy }): ReactNode {
  const [focusUnavailable, setFocusUnavailable] = useState(false);
  const rows = [
    ["hatched", f.system, f.unavailable, "italic", false, true],
    ["bg-kind-tool", f.tools, f.toolCount, "", false, false],
    ["bg-kind-request", f.messages, f.eventCount, "", false, false],
    ["border border-dashed border-subtle", f.removed, f.hiddenCount, "", true, false]
  ] as const;
  return (
    <div className="font-mono text-[12px]">
      <div className="mb-3 flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          aria-pressed={!focusUnavailable}
          onClick={() => setFocusUnavailable(false)}
          className={cx(FIG_BTN, figBtnTone(!focusUnavailable))}
        >
          {f.sawRecorded}
        </button>
        <button
          type="button"
          aria-pressed={focusUnavailable}
          onClick={() => setFocusUnavailable(true)}
          className={cx(FIG_BTN, figBtnTone(focusUnavailable))}
        >
          {f.sawAll}
        </button>
      </div>
      <div className="mb-3 grid h-3 grid-cols-3 gap-1 overflow-hidden rounded-[3px]" aria-hidden="true">
        <div
          className={cx(
            "hatched fig-shift rounded-[2px]",
            focusUnavailable ? "opacity-100 ring-1 ring-subtle" : "opacity-55"
          )}
        />
        <div className={cx("fig-shift rounded-[2px] bg-kind-tool", focusUnavailable ? "opacity-30" : "opacity-100")} />
        <div
          className={cx("fig-shift rounded-[2px] bg-kind-request", focusUnavailable ? "opacity-30" : "opacity-100")}
        />
      </div>
      <ul className="space-y-1.5">
        {rows.map(([mark, label, value, cls, struck, isUnavailable]) => {
          const dimmed = focusUnavailable ? !isUnavailable : isUnavailable;
          return (
            <li
              key={label}
              className={cx(
                "fig-shift -mx-1.5 flex items-center gap-2.5 rounded-[4px] px-1.5 py-0.5",
                dimmed ? "opacity-50" : "opacity-100",
                !dimmed && focusUnavailable && "bg-accent/70"
              )}
            >
              <span className={cx("size-2.5 shrink-0 rounded-[2px]", mark)} aria-hidden="true" />
              <span className={cx("flex-1", struck ? "text-muted-foreground line-through" : "text-foreground")}>
                {label}
              </span>
              <span className={cx("text-muted-foreground", cls)}>{value}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
