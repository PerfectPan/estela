import { Fragment, type ReactNode, useState } from "react";
import { cx } from "@/lib/cva.ts";
import { FIG_BTN, figBtnTone, type FigureCopy, searchBox } from "./shared.tsx";

export function SearchFigure({ f }: { f: FigureCopy }): ReactNode {
  const [highlighted, setHighlighted] = useState(true);
  const hl = highlighted
    ? "rounded-[2px] bg-[color-mix(in_srgb,var(--kind-user)_34%,transparent)] text-foreground"
    : "bg-transparent text-foreground";
  const liCls = "fig-shift -mx-1.5 flex items-center gap-2.5 rounded-[4px] px-1.5 py-1";
  const badge = "shrink-0 rounded-[3px] border border-input bg-background px-1.5 text-muted-foreground";
  return (
    <div className="font-mono text-[11px]">
      {searchBox(f.searchQuery)}
      <div className="mt-2 flex items-center justify-end gap-1.5">
        <button
          type="button"
          aria-pressed={highlighted}
          onClick={() => setHighlighted(true)}
          className={cx(FIG_BTN, figBtnTone(highlighted))}
        >
          {f.searchHighlight}
        </button>
        <button
          type="button"
          aria-pressed={!highlighted}
          onClick={() => setHighlighted(false)}
          className={cx(FIG_BTN, figBtnTone(!highlighted))}
        >
          {f.searchTop}
        </button>
      </div>
      <ul className="mt-2 space-y-1">
        {f.searchHits.map((hit, i) => {
          const focused = i === 0;
          return (
            <li
              key={hit}
              className={cx(
                liCls,
                focused
                  ? highlighted
                    ? "bg-accent/70 opacity-100"
                    : "bg-background opacity-100 ring-1 ring-input"
                  : highlighted
                    ? "opacity-90"
                    : "opacity-45"
              )}
            >
              <span className="min-w-0 flex-1 truncate text-foreground">
                {hit.split(f.searchQuery).map((p, j) => (
                  <Fragment key={j}>
                    {j > 0 ? <mark className={cx("fig-shift", hl)}>{f.searchQuery}</mark> : null}
                    {p}
                  </Fragment>
                ))}
              </span>
              {focused ? <span className={badge}>{f.openEvent}</span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
