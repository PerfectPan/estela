import { dur } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import * as tm from "../model/timeline-model.ts";

export type BrushEdge = "from" | "to";

// prettier-ignore
const HANDLE = {
  y: tm.LAYOUT.handleY, width: '6', height: '18', rx: '3', fill: 'var(--muted)', stroke: 'var(--kind-request)',
  'stroke-width': '1.2', 'pointer-events': 'none'
} as const;
const HIT = {
  y: tm.LAYOUT.handleY - 5,
  width: "24",
  height: "28",
  fill: "transparent",
  class: "cursor-ew-resize touch-none outline-none",
  tabindex: 0,
  role: "slider",
  "aria-orientation": "horizontal"
} as const;

export function BrushHandle(props: {
  edge: BrushEdge;
  scale: tm.TimeScale;
  edges: tm.TimeRange;
  active: boolean;
  bottom: number;
  onDown: (edge: BrushEdge, e: PointerEvent) => void;
  onKey: (edge: BrushEdge, e: KeyboardEvent) => void;
}) {
  const x = () => tm.xOf(props.scale, props.edges[props.edge]);
  const now = () => props.edges[props.edge] - props.scale.start;
  return (
    <g class="brush-handle" data-idle={props.active ? "false" : "true"}>
      {props.active && (
        <line
          x1={x()}
          y1="10"
          x2={x()}
          y2={props.bottom - 2}
          stroke="var(--kind-request)"
          stroke-width="1"
          stroke-opacity="0.7"
        />
      )}
      <rect {...HANDLE} data-thumb="true" x={x() - 3} />
      <rect
        {...HIT}
        x={x() - 12}
        aria-label={t(props.edge === "from" ? "timeline.rangeStart" : "timeline.rangeEnd")}
        aria-valuemin={0}
        aria-valuemax={Math.round(props.scale.end - props.scale.start)}
        aria-valuenow={Math.round(now())}
        aria-valuetext={dur(now())}
        data-testid={`brush-${props.edge}`}
        onPointerDown={(e) => props.onDown(props.edge, e)}
        onKeyDown={(e) => props.onKey(props.edge, e)}
      />
    </g>
  );
}
