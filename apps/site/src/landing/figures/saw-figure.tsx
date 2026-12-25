import type { ReactNode } from "react";
import { cx } from "@/lib/cva.ts";
import type { FigureCopy } from "./shared.tsx";

export function SawFigure({ f }: { f: FigureCopy }): ReactNode {
  const rows = [
    ["hatched", f.system, f.unavailable, "italic", false],
    ["bg-kind-tool", f.tools, f.toolCount, "", false],
    ["bg-kind-request", f.messages, f.eventCount, "", false],
    ["border border-dashed border-subtle", f.removed, f.hiddenCount, "", true]
  ] as const;
  return (
    <div className="font-mono text-[12px]" aria-hidden="true">
      <div className="mb-4 grid h-3 grid-cols-3 gap-1 overflow-hidden rounded-[3px]">
        <div className="hatched rounded-[2px]" />
        <div className="rounded-[2px] bg-kind-tool" />
        <div className="rounded-[2px] bg-kind-request" />
      </div>
      <ul className="space-y-2">
        {rows.map(([mark, label, value, cls, struck]) => (
          <li key={label} className="flex items-center gap-2.5">
            <span className={cx("size-2.5 shrink-0 rounded-[2px]", mark)} />
            <span className={cx("flex-1", struck ? "text-muted-foreground line-through" : "text-foreground")}>
              {label}
            </span>
            <span className={cx("text-muted-foreground", cls)}>{value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
