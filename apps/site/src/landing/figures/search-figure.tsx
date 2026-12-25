import { Fragment, type ReactNode } from "react";
import { cx } from "@/lib/cva.ts";
import { type FigureCopy, searchBox } from "./shared.tsx";

export function SearchFigure({ f }: { f: FigureCopy }): ReactNode {
  const hl = "rounded-[2px] bg-[color-mix(in_srgb,var(--kind-user)_30%,transparent)] text-foreground";
  const liCls = "-mx-1.5 flex items-center gap-2.5 rounded-[4px] px-1.5 py-1";
  const badge = "shrink-0 rounded-[3px] border border-input bg-background px-1.5 text-muted-foreground";
  return (
    <div className="font-mono text-[11px]" aria-hidden="true">
      {searchBox(f.searchQuery)}
      <ul className="mt-3 space-y-1">
        {f.searchHits.map((hit, i) => (
          <li key={hit} className={cx(liCls, i === 0 && "bg-background")}>
            <span className="min-w-0 flex-1 truncate text-foreground">
              {hit.split(f.searchQuery).map((p, j) => (
                <Fragment key={j}>
                  {j > 0 ? <mark className={hl}>{f.searchQuery}</mark> : null}
                  {p}
                </Fragment>
              ))}
            </span>
            {i === 0 ? <span className={badge}>{f.openEvent}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
