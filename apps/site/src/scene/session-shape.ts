import type { Locale } from "@/i18n/locale.ts";

type RequestBar = { step: number; tokens: number; shadowed: boolean };
type SubagentLane = { spawnStep: number; bars: RequestBar[] };
export type SessionShape = {
  main: RequestBar[];
  lanes: SubagentLane[];
  compaction: { step: number; before: number; after: number };
  prompts: number[];
  selected: number;
  maxTokens: number;
};

export type SessionMilestone = {
  index: number;
  lane: "main" | "subagent";
  laneIndex: number;
  requestOrdinal: number;
  step: number;
  tokens: number;
  spawnStep?: number;
};

export const DEFAULT_MILESTONE_INDEX = 3;
export const MILESTONE_ORDER = [0, 1, 2, 3, 4, 5] as const;

const [MAIN_REQUESTS, COMPACTION_AFTER, CONTEXT_AFTER] = [36, 22, 41_800];

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function growth(random: () => number, start: number, count: number, from: number, step: number): RequestBar[] {
  const bars: RequestBar[] = [];
  let tokens = from;
  for (let i = 0; i < count; i++) {
    bars.push({ step: start + i, tokens: Math.round(tokens), shadowed: false });
    tokens += step * (0.45 + random()) + (random() < 0.18 ? step * (2 + random() * 2) : 0);
  }
  return bars;
}

export function sessionShape(): SessionShape {
  const random = mulberry32(0x5e55);
  const before = growth(random, 0, COMPACTION_AFTER, 16_400, 6_300);
  const after = growth(random, COMPACTION_AFTER, MAIN_REQUESTS - COMPACTION_AFTER, CONTEXT_AFTER, 5_200);
  const main = [...before.map((b) => ({ ...b, shadowed: true })), ...after];
  const lanes: SubagentLane[] = [
    { spawnStep: 7, bars: growth(random, 7.5, 8, 9_200, 3_900) },
    { spawnStep: 27, bars: growth(random, 27.5, 6, 7_600, 4_400) }
  ];
  const peak = before.at(-1)!.tokens;
  return {
    main,
    lanes,
    compaction: { step: COMPACTION_AFTER - 0.5, before: peak, after: CONTEXT_AFTER },
    prompts: [0, 6, 13, 19, 25, 31],
    selected: COMPACTION_AFTER,
    maxTokens: Math.max(...main.map((b) => b.tokens), ...lanes.flatMap((l) => l.bars.map((b) => b.tokens)))
  };
}

export function sessionMilestones(shape: SessionShape): SessionMilestone[] {
  const mainStart = shape.main[0]!;
  const lane0 = shape.lanes[0]!;
  const lane0First = lane0.bars[0]!;
  const peak = shape.main.find((b) => b.step === COMPACTION_AFTER - 1)!;
  const postCompaction = shape.main.find((b) => b.step === COMPACTION_AFTER)!;
  const lane1 = shape.lanes[1]!;
  const lane1First = lane1.bars[0]!;
  const mainLast = shape.main.at(-1)!;
  return [
    { index: 0, lane: "main", laneIndex: 0, requestOrdinal: 1, step: mainStart.step, tokens: mainStart.tokens },
    {
      index: 1,
      lane: "subagent",
      laneIndex: 0,
      requestOrdinal: 1,
      step: lane0First.step,
      tokens: lane0First.tokens,
      spawnStep: lane0.spawnStep
    },
    {
      index: 2,
      lane: "main",
      laneIndex: 0,
      requestOrdinal: COMPACTION_AFTER,
      step: peak.step,
      tokens: peak.tokens
    },
    {
      index: 3,
      lane: "main",
      laneIndex: 0,
      requestOrdinal: COMPACTION_AFTER + 1,
      step: postCompaction.step,
      tokens: postCompaction.tokens
    },
    {
      index: 4,
      lane: "subagent",
      laneIndex: 1,
      requestOrdinal: 1,
      step: lane1First.step,
      tokens: lane1First.tokens,
      spawnStep: lane1.spawnStep
    },
    {
      index: 5,
      lane: "main",
      laneIndex: 0,
      requestOrdinal: shape.main.length,
      step: mainLast.step,
      tokens: mainLast.tokens
    }
  ];
}

export const compactTokens = (tokens: number): string => `${Math.round(tokens / 1000)}k`;

export const formatExactTokens = (tokens: number): string => tokens.toLocaleString("en-US");

export function formatCompactionSummary(compaction: SessionShape["compaction"], locale: Locale, label: string): string {
  if (locale === "zh-CN") {
    const beforeWan = (compaction.before / 10_000).toFixed(1);
    const afterWan = (compaction.after / 10_000).toFixed(1);
    return `${label} · 输入从 ${beforeWan} 万降至 ${afterWan} 万个 Token`;
  }
  return `${label} · ${compactTokens(compaction.before)} → ${compactTokens(compaction.after)} input tokens`;
}

export function formatMilestoneReadout(
  milestone: SessionMilestone,
  locale: Locale,
  labels: { mainLane: string; subagentLane: string }
): string {
  const laneText = milestone.lane === "main" ? labels.mainLane : `${labels.subagentLane} ${milestone.laneIndex + 1}`;
  const count = formatExactTokens(milestone.tokens);
  if (locale === "zh-CN") {
    return `${laneText} · 第 ${milestone.requestOrdinal} 次请求 · 输入 ${count} 个 Token`;
  }
  return `${laneText} · Request ${milestone.requestOrdinal} · ${count} input tokens`;
}
