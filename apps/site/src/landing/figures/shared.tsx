import type { ReactNode } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { SessionShape } from "@/scene/session-shape.ts";
import { SearchIcon } from "@/components/icons/search-icon.tsx";
import { cx } from "@/lib/cva.ts";

export type FigureCopy = Dictionary["answers"]["figure"];

export const svg = (children: ReactNode, h = 140, fs = "10", cls = "h-auto w-full") => (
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
    const op = dim && b.shadowed ? 0.4 : 1;
    return (
      <rect key={b.step} x={x(b.step) - w / 2} y={base - bh} width={w} height={bh} rx={rx} fill={fill} opacity={op} />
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
    {right ? <span className="text-[11px] text-muted-foreground">{right}</span> : null}
  </p>
);
