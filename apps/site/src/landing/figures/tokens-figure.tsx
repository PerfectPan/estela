import { type ReactNode, useState } from "react";
import { formatExactTokens, type SessionShape } from "@/scene/session-shape.ts";
import { cx } from "@/lib/cva.ts";
import { FIG_BTN, figBtnTone, type FigureCopy, svg } from "./shared.tsx";

export function TokensFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const [pick, setPick] = useState<"peak" | "post">("peak");
  const x = (s: number) => 10 + s * 8.6;
  const cx0 = x(shape.compaction.step);
  const peakBar = shape.main[21]!;
  const postBar = shape.main[22]!;
  const selected = pick === "peak" ? peakBar : postBar;
  const errTri = { d: "M4.5 0.5 L8.8 8.5 H0.2 Z", stroke: "var(--destructive)", fill: "none", strokeWidth: "1.2" };
  return (
    <div className="font-mono text-[11px]">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-foreground tabular-nums">
          #{selected.step + 1} · {formatExactTokens(selected.tokens)}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={pick === "peak"}
            onClick={() => setPick("peak")}
            className={cx(FIG_BTN, figBtnTone(pick === "peak"))}
          >
            {f.tokensPeak}
          </button>
          <button
            type="button"
            aria-pressed={pick === "post"}
            onClick={() => setPick("post")}
            className={cx(FIG_BTN, figBtnTone(pick === "post"))}
          >
            {f.tokensPost}
          </button>
        </div>
      </div>
      {svg(
        <>
          <line x1="0" x2="320" y1="88.5" y2="88.5" stroke="var(--input)" />
          {shape.main.map((b) => {
            const bh = (b.tokens / shape.maxTokens) * 78;
            const isSel = b.step === selected.step;
            return (
              <rect
                key={b.step}
                className="fig-bar"
                x={x(b.step) - 3}
                y={88 - bh}
                width="6"
                height={bh}
                rx="1"
                fill="var(--kind-request)"
                opacity={isSel ? 1 : 0.38}
              />
            );
          })}
          <line x1={cx0} x2={cx0} y1="4" y2="88" stroke="var(--muted-foreground)" strokeDasharray="3 3" />
          {shape.prompts.map((s) => (
            <rect key={s} x={x(s) - 3} y="95" width="6" height="6" rx="1" fill="var(--kind-user)" />
          ))}
          <g transform={`translate(${x(16) - 6} 92)`} stroke="var(--destructive)" fill="none" strokeWidth="1.4">
            <path d="M6 1 L11.5 11 H0.5 Z" strokeLinejoin="round" />
            <path d="M6 5 V7.3 M6 9 V9.1" strokeLinecap="round" />
          </g>
          <g fill="var(--subtle-foreground)">
            <rect x="8" y="112" width="6" height="6" rx="1" fill="var(--kind-user)" />
            <text x="18" y="118">
              {f.prompt}
            </text>
            <path transform="translate(108 110)" strokeLinejoin="round" {...errTri} />
            <text x="122" y="118">
              {f.failed}
            </text>
          </g>
        </>,
        124
      )}
    </div>
  );
}
