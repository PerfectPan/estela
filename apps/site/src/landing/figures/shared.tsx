import type { ReactNode } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { SessionShape } from "@/scene/session-shape.ts";
import { SearchIcon } from "@/components/icons/search-icon.tsx";
import { cx } from "@/lib/cva.ts";

export type FigureCopy = Dictionary["answers"]["figure"];

export const FIG_BTN =
  "inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px] transition-colors focus-visible:ring-[2px] focus-visible:ring-ring focus-visible:outline-none";

export const figBtnTone = (active: boolean) =>
  active ? "bg-foreground text-background" : "bg-accent/80 text-muted-foreground hover:bg-accent hover:text-foreground";

export const svg = (children: ReactNode, h = 132, fs = "10", cls = "h-auto w-full") => (
  <svg viewBox={`0 0 320 ${h}`} className={cls} aria-hidden="true" fontFamily="var(--font-mono)" fontSize={fs}>
    {children}
  </svg>
);

export const bars = (
  list: SessionShape["main"],
  x: (s: number) => number,
  h: (t: number) => number,
  base: number,
  w: number,
  rx: number,
  fill = "var(--kind-request)",
  dim = false
) =>
  list.map((b) => {
    const bh = h(b.tokens);
    const op = dim && b.shadowed ? 0.36 : 1;
    return (
      <rect
        key={b.step}
        className="fig-bar"
        x={x(b.step) - w / 2}
        y={base - bh}
        width={w}
        height={bh}
        rx={rx}
        fill={fill}
        opacity={op}
      />
    );
  });

export const head = (labels: string[]) =>
  labels.map((l, i) => (
    <div key={i} className={cx("truncate border-b border-border py-1 text-subtle", i > 0 && "text-right")}>
      {l}
    </div>
  ));

export const searchBox = (query: string, right?: string) => (
  <p className="flex h-8 items-center gap-2 rounded-md border border-input bg-background px-3">
    <SearchIcon size={14} className="shrink-0 text-subtle" />
    <span className="flex-1 truncate text-foreground">{query}</span>
    {right ? <span className="text-[11px] text-muted-foreground tabular-nums">{right}</span> : null}
  </p>
);
