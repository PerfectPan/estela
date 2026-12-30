import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import type { SessionMilestone, SessionShape } from "./session-shape.ts";
import { formatCompactionSummary } from "./session-shape.ts";

const [WIDTH, HEIGHT, LEFT, RIGHT, BASE, MAIN_H, LANE_TOP, LANE_ROW, LANE_H] = [
  760, 466, 28, 732, 294, 224, 330, 56, 40
];

type WakeFallbackProps = {
  locale: Locale;
  shape: SessionShape;
  milestones: SessionMilestone[];
  milestoneIndex: number;
  t: Dictionary;
  className?: string;
  onSelectMilestone?: (index: number) => void;
};

/** Prerendered SVG timeline fallback when WebGL is unavailable, loading, or reduced motion is preferred. */
export function WakeFallback({
  locale,
  shape,
  milestones,
  milestoneIndex,
  t,
  className,
  onSelectMilestone
}: WakeFallbackProps) {
  const last = Math.max(...shape.main.map((b) => b.step));
  const x = (step: number) => LEFT + (step / last) * (RIGHT - LEFT);
  const barW = ((RIGHT - LEFT) / last) * 0.62;
  const mainH = (tokens: number) => (tokens / shape.maxTokens) * MAIN_H;
  const laneH = (tokens: number) => Math.min((tokens / shape.maxTokens) * LANE_H * 3, LANE_H);
  const active = milestones[milestoneIndex] ?? milestones[0]!;
  const ruleX = x(shape.compaction.step);
  const ruleTop = BASE - mainH(shape.compaction.before) - 18;
  const scene = t.hero.scene;
  const compLabel = formatCompactionSummary(shape.compaction, locale, scene.compaction);
  const compLabelX = Math.min(ruleX + 8, RIGHT - (locale === "zh-CN" ? 260 : 210));

  const activeRect = (() => {
    if (active.lane === "main") {
      const h = mainH(active.tokens);
      return { cx: x(active.step), y: BASE - h, h, color: "var(--kind-request)" };
    }
    const base = LANE_TOP + active.laneIndex * LANE_ROW + LANE_H;
    const h = laneH(active.tokens);
    return { cx: x(active.step), y: base - h, h, color: "var(--kind-subagent)" };
  })();

  const selFill = `color-mix(in srgb, ${activeRect.color} 16%, transparent)`;
  const selStroke = `color-mix(in srgb, ${activeRect.color} 68%, transparent)`;
  const activeBadgeText = `${active.lane === "main" ? scene.mainLane : `${scene.subagentLane} ${active.laneIndex + 1}`} · #${active.requestOrdinal}`;
  let estTextW = 0;
  for (const ch of activeBadgeText) {
    estTextW += ch.charCodeAt(0) > 0x7f ? 11.5 : 7.2;
  }
  const badgeW = Math.max(92, estTextW + 18);
  let badgeCx = Math.min(Math.max(activeRect.cx, LEFT + badgeW / 2), RIGHT - badgeW / 2);
  const badgeY = Math.max(activeRect.y - 30, 8);
  // Keep the selected milestone pill clear of the compaction callout when Peak (#22) sits near the dashed rule.
  if (badgeY + 20 > ruleTop - 2 && badgeY < ruleTop + 18 && badgeCx + badgeW / 2 > compLabelX - 8) {
    badgeCx = Math.max(LEFT + badgeW / 2, ruleX - 10 - badgeW / 2);
  }

  return (
    <svg
      className={className}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={scene.label}
      fontFamily="var(--font-mono)"
      fontSize="11"
    >
      <line x1={LEFT} x2={RIGHT} y1={BASE + 0.5} y2={BASE + 0.5} stroke="var(--input)" />
      {shape.main.map((b) => {
        const isSelected = active.lane === "main" && b.step === active.step;
        const h = mainH(b.tokens);
        return (
          <rect
            key={b.step}
            className="fig-bar"
            x={x(b.step) - barW / 2}
            y={BASE - h}
            width={barW}
            height={h}
            rx="1.5"
            fill="var(--kind-request)"
            opacity={isSelected ? 1 : b.shadowed ? 0.36 : 0.78}
          />
        );
      })}
      <line
        x1={ruleX}
        x2={ruleX}
        y1={ruleTop}
        y2={BASE}
        stroke="var(--muted-foreground)"
        strokeDasharray="4 4"
        strokeWidth="1.2"
      />
      <text x={compLabelX} y={ruleTop + 10} fill="var(--muted-foreground)">
        {compLabel}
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
              const isSelected = active.lane === "subagent" && active.laneIndex === index && b.step === active.step;
              const h = laneH(b.tokens);
              return (
                <rect
                  key={b.step}
                  className="fig-bar"
                  x={x(b.step) - barW / 2}
                  y={base - h}
                  width={barW}
                  height={h}
                  rx="1.5"
                  fill="var(--kind-subagent)"
                  opacity={isSelected ? 1 : 0.72}
                />
              );
            })}
          </g>
        );
      })}
      <g className="pointer-events-none">
        <rect
          x={activeRect.cx - barW / 2 - 5}
          y={activeRect.y - 6}
          width={barW + 10}
          height={activeRect.h + 8}
          rx="3"
          fill={selFill}
          stroke={selStroke}
          strokeWidth="1.2"
        />
        <rect
          x={badgeCx - badgeW / 2}
          y={badgeY}
          width={badgeW}
          height={20}
          rx="4"
          fill="var(--background)"
          stroke={selStroke}
          strokeWidth="1"
        />
        <text x={badgeCx} y={badgeY + 13.5} textAnchor="middle" fill="var(--foreground)" fontWeight="500">
          {activeBadgeText}
        </text>
      </g>
      {onSelectMilestone
        ? milestones.map((m) => {
            const cx = x(m.step);
            const yTop = m.lane === "main" ? BASE - mainH(m.tokens) - 24 : LANE_TOP + m.laneIndex * LANE_ROW - 6;
            const hitH = m.lane === "main" ? mainH(m.tokens) + 32 : LANE_H + 14;
            return (
              <rect
                key={m.index}
                x={cx - Math.max(barW, 18) / 2}
                y={yTop}
                width={Math.max(barW, 18)}
                height={hitH}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => onSelectMilestone(m.index)}
              />
            );
          })
        : null}
      <text x={RIGHT} y={HEIGHT - 6} textAnchor="end" fill="var(--subtle-foreground)">
        {scene.sample} · {scene.context}
      </text>
      <text x={x(shape.lanes[0]!.bars.at(-1)!.step) + 14} y={LANE_TOP + LANE_H - 4} fill="var(--lane-link)">
        {scene.lane}
      </text>
    </svg>
  );
}
