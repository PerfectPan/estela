import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { SessionShape } from "./session-shape.ts";
import { compactTokens } from "./session-shape.ts";

const [WIDTH, HEIGHT, LEFT, RIGHT, BASE, MAIN_H, LANE_TOP, LANE_ROW, LANE_H] = [
  760, 470, 30, 730, 300, 230, 334, 56, 40
];

/** Prerendered SVG timeline fallback when WebGL is unavailable, loading, or reduced motion is preferred. */
export function WakeFallback({ shape, t, className }: { shape: SessionShape; t: Dictionary; className?: string }) {
  const last = Math.max(...shape.main.map((b) => b.step));
  const x = (step: number) => LEFT + (step / last) * (RIGHT - LEFT);
  const barW = ((RIGHT - LEFT) / last) * 0.62;
  const mainH = (tokens: number) => (tokens / shape.maxTokens) * MAIN_H;
  const laneH = (tokens: number) => (tokens / shape.maxTokens) * LANE_H * 3;
  const selected = shape.main.find((b) => b.step === shape.selected)!;
  const ruleX = x(shape.compaction.step);
  const ruleTop = BASE - mainH(shape.compaction.before) - 18;
  const scene = t.hero.scene;
  const [selH, selX] = [mainH(selected.tokens), x(selected.step) - barW / 2];
  const selFill = "color-mix(in srgb, var(--kind-request) 12%, transparent)";
  const selStroke = "color-mix(in srgb, var(--kind-request) 55%, transparent)";
  const svgProps = {
    viewBox: `0 0 ${WIDTH} ${HEIGHT}`,
    role: "img",
    fontFamily: "var(--font-mono)",
    fontSize: "11"
  } as const;
  const barRect = (key: number, bx: number, by: number, h: number, fill: string, op = 1) => (
    <rect key={key} x={bx} y={by} width={barW} height={h} rx="1.5" fill={fill} opacity={op} />
  );
  return (
    <svg className={className} aria-label={scene.label} {...svgProps}>
      <line x1={LEFT} x2={RIGHT} y1={BASE + 0.5} y2={BASE + 0.5} stroke="var(--input)" />
      {shape.main.map((b) => {
        if (b.step === shape.selected) {
          return null;
        }
        const h = mainH(b.tokens);
        return barRect(b.step, x(b.step) - barW / 2, BASE - h, h, "var(--kind-request)", b.shadowed ? 0.45 : 1);
      })}
      <g>
        <rect
          x={selX - 5}
          y={BASE - selH - 6}
          width={barW + 10}
          height={selH + 6}
          rx="3"
          fill={selFill}
          stroke={selStroke}
        />
        {barRect(-1, selX, BASE - selH, selH, "var(--kind-request)")}
        <text x={selX + barW / 2} y={BASE - selH - 16} textAnchor="middle" fill="var(--foreground)">
          {scene.selected}
        </text>
      </g>
      <line
        x1={ruleX}
        x2={ruleX}
        y1={ruleTop}
        y2={BASE}
        stroke="var(--muted-foreground)"
        strokeDasharray="4 4"
        strokeWidth="1.2"
      />
      <text x={ruleX + 8} y={ruleTop + 10} fill="var(--muted-foreground)">
        {scene.compaction} · {compactTokens(shape.compaction.before)} → {compactTokens(shape.compaction.after)}
      </text>
      {shape.prompts.map((step) => (
        <rect key={step} x={x(step) - 3.5} y={BASE + 8} width="7" height="7" rx="1" fill="var(--kind-user)" />
      ))}
      {shape.lanes.map((lane, index) => {
        const base = LANE_TOP + index * LANE_ROW + LANE_H;
        const first = lane.bars[0]!;
        const d = `M${x(lane.spawnStep)} ${BASE + 20} V${base - 4} H${x(first.step) - barW / 2 - 3}`;
        const x2 = x(lane.bars.at(-1)!.step) + barW;
        return (
          <g key={lane.spawnStep}>
            <path d={d} fill="none" stroke="var(--lane-link)" strokeDasharray="2 3" />
            <line x1={x(first.step) - barW} x2={x2} y1={base + 0.5} y2={base + 0.5} stroke="var(--border)" />
            {lane.bars.map((b) => {
              const h = Math.min(laneH(b.tokens), LANE_H);
              return barRect(b.step, x(b.step) - barW / 2, base - h, h, "var(--kind-subagent)");
            })}
          </g>
        );
      })}
      <text x={RIGHT} y={HEIGHT - 6} textAnchor="end" fill="var(--subtle-foreground)">
        {scene.sample} · {scene.context}
      </text>
      <text x={x(shape.lanes[0]!.bars.at(-1)!.step) + 14} y={LANE_TOP + LANE_H - 4} fill="var(--lane-link)">
        {scene.lane}
      </text>
    </svg>
  );
}
