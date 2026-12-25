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
    selected: MAIN_REQUESTS - 1,
    maxTokens: Math.max(...main.map((b) => b.tokens), ...lanes.flatMap((l) => l.bars.map((b) => b.tokens)))
  };
}

export const compactTokens = (tokens: number): string => `${Math.round(tokens / 1000)}k`;
