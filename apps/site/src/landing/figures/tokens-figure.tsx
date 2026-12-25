import type { ReactNode } from "react";
import type { SessionShape } from "@/scene/session-shape.ts";
import { bars, type FigureCopy, svg } from "./shared.tsx";

export function TokensFigure({ f, shape }: { f: FigureCopy; shape: SessionShape }): ReactNode {
  const x = (s: number) => 10 + s * 8.6;
  const cx0 = x(shape.compaction.step);
  const selFill = "color-mix(in srgb, var(--kind-request) 10%, transparent)";
  const selStroke = "color-mix(in srgb, var(--kind-request) 55%, transparent)";
  const errTri = { d: "M4.5 0.5 L8.8 8.5 H0.2 Z", stroke: "var(--destructive)", fill: "none", strokeWidth: "1.2" };
  return svg(
    <>
      <rect x={x(24) - 5} y="4" width={x(30) - x(24) + 10} height="112" rx="3" fill={selFill} stroke={selStroke} />
      <line x1="0" x2="320" y1="104.5" y2="104.5" stroke="var(--input)" />
      {bars(shape.main, x, (tok) => (tok / shape.maxTokens) * 92, 104, 6, 1)}
      <line x1={cx0} x2={cx0} y1="6" y2="104" stroke="var(--muted-foreground)" strokeDasharray="3 3" />
      {shape.prompts.map((s) => (
        <rect key={s} x={x(s) - 3} y="111" width="6" height="6" rx="1" fill="var(--kind-user)" />
      ))}
      <g transform={`translate(${x(16) - 6} 108)`} stroke="var(--destructive)" fill="none" strokeWidth="1.4">
        <path d="M6 1 L11.5 11 H0.5 Z" strokeLinejoin="round" />
        <path d="M6 5 V7.3 M6 9 V9.1" strokeLinecap="round" />
      </g>
      <g fill="var(--subtle-foreground)">
        <rect x="8" y="128" width="6" height="6" rx="1" fill="var(--kind-user)" />
        <text x="18" y="134">
          {f.prompt}
        </text>
        <path transform="translate(108 126)" strokeLinejoin="round" {...errTri} />
        <text x="122" y="134">
          {f.failed}
        </text>
      </g>
    </>
  );
}
