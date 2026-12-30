import { mainAgentId, type TimelineLane, type Trace, type TraceEvent } from "@rivus/estela-kernel";
import { createSignal } from "solid-js";
import { translate as t } from "@/i18n/locale.ts";

export type TimeScale = { start: number; end: number; x0: number; x1: number };
export type TimeRange = { from: number; to: number };
export type BarInput = { ts: number; tokens?: number; id: string };
export type Bar = { x: number; tokens?: number; id: string; count: number };
export type Mark = { ts: number; id: string };
export type CompactionMark = Mark & { preTokens?: number; postTokens?: number };
export interface LaneDraw {
  lane: TimelineLane;
  bars: BarInput[];
  tools: Mark[];
  prompts: Mark[];
  failed: Mark[];
  compactions: CompactionMark[];
  from?: number;
  to?: number;
  spawn?: Mark;
}
export type TimelineData = {
  main: LaneDraw;
  subs: LaneDraw[];
  start: number;
  end: number;
  top: number;
  timed: boolean;
};
export type LabelBox = { x: number; width: number; flipped: boolean };
export type LabelSlot =
  | { kind: "boxed"; box: LabelBox; more: number }
  | { kind: "clustered"; clusterOf: number }
  | { kind: "unplaced" };

// prettier-ignore
export const LAYOUT = {
  labelX: 20, x0: 148, maxX0: 280, right: 36, baseline: 74, barMax: 52,
  toolY: 77, promptY: 90, failedY: 83, firstLane: 104, laneStep: 26, maxSubLanes: 6, handleY: 90,
} as const;
export const COMPACTION_PAD = 8;
export const MAIN_GAP = 3.5;
export const SUB_GAP = 5;
export const subBarW = (bar: Bar) => Math.min(7, 3 + bar.count);
/** @internal */
export const LABEL_ROW = { y: 4, height: 18 } as const;

export const axisTop = (lanes: number, extra: boolean) => {
  const rows = lanes + (extra ? 1 : 0);
  return rows === 0 ? LAYOUT.firstLane - 4 : LAYOUT.firstLane + LAYOUT.laneStep * (rows - 1) + 14;
};
export const moreCompactionsText = (more: number) =>
  more > 0 ? `  ${t("timeline.moreCompactions", { count: more })}` : "";
export const ruleTarget = (x: number) => ({ x: x - 4, y: LABEL_ROW.y, width: 8, height: LABEL_ROW.height });
export const makeScale = (start: number, end: number, x0: number, x1: number): TimeScale => ({
  start,
  end: end > start ? end : start + 1000,
  x0,
  x1: x1 > x0 ? x1 : x0 + 1
});
export const xOf = (s: TimeScale, ts: number) => s.x0 + ((ts - s.start) / (s.end - s.start)) * (s.x1 - s.x0);
export const tsOf = (s: TimeScale, x: number) =>
  s.start + ((Math.min(s.x1, Math.max(s.x0, x)) - s.x0) / (s.x1 - s.x0)) * (s.end - s.start);

const [S, M, H] = [1000, 60_000, 3_600_000];
// prettier-ignore
const STEPS = [S, 2 * S, 5 * S, 10 * S, 15 * S, 30 * S, M, 2 * M, 3 * M, 5 * M, 6 * M, 10 * M, 15 * M, 30 * M, H, 2 * H, 3 * H, 6 * H, 12 * H, 24 * H];

/** @internal */
export const niceStep = (ms: number, maxTicks: number) =>
  STEPS.find((step) => ms / step <= maxTicks) ?? Math.ceil(ms / (24 * H) / maxTicks) * 24 * H;

export function axisTicks(scale: TimeScale, maxTicks: number): number[] {
  const [dur, out] = [scale.end - scale.start, [] as number[]];
  const step = niceStep(dur, maxTicks);
  for (let at = 0; at <= dur + 1e-6; at += step) {
    out.push(at);
  }
  return out;
}

export function tokenGrid(top: number, max = 2): number[] {
  if (!(top > 0)) {
    return [];
  }
  const pow = 10 ** Math.floor(Math.log10(top / max));
  const cands = [1, 2, 5, 10, 20, 50].map((m) => m * pow);
  const step = cands.find((c) => Math.floor(top / c) <= max) ?? cands.at(-1)!;
  const out: number[] = [];
  for (let v = step; v <= top; v += step) {
    out.push(v);
  }
  return out;
}

export const normalizeRange = (a: number, b: number, start: number, end: number): TimeRange => {
  const lo = Math.max(start, Math.min(a, b));
  return { from: lo, to: Math.max(lo, Math.min(end, Math.max(a, b))) };
};
export const isFullRange = (r: TimeRange | undefined, s: TimeScale) =>
  r === undefined || (r.from <= s.start && r.to >= s.end);
export const inRange = (ts: number, r: TimeRange | undefined) => r === undefined || (ts >= r.from && ts <= r.to);

export function stepEdge(r: TimeRange, edge: "from" | "to", dir: -1 | 1, big: boolean, s: TimeScale): TimeRange {
  const step = Math.max(1, (s.end - s.start) * (big ? 0.1 : 0.01)) * dir;
  return edge === "from"
    ? { from: Math.min(r.to, Math.max(s.start, r.from + step)), to: r.to }
    : { from: r.from, to: Math.max(r.from, Math.min(s.end, r.to + step)) };
}

export const edgeTo = (r: TimeRange, edge: "from" | "to", where: "start" | "end", s: TimeScale): TimeRange => {
  const target = where === "start" ? s.start : s.end;
  return edge === "from" ? { from: Math.min(r.to, target), to: r.to } : { from: r.from, to: Math.max(r.from, target) };
};

function* bucketed(inputs: readonly BarInput[], scale: TimeScale, minGap: number) {
  let [bucket, col] = [-1, Number.NEGATIVE_INFINITY];
  for (const input of inputs) {
    const x = xOf(scale, input.ts);
    if (bucket < 0 || x - col >= minGap) {
      [bucket, col] = [bucket + 1, x];
    }
    yield { input, x, bucket };
  }
}

export function bucketBars(inputs: readonly BarInput[], scale: TimeScale, minGap: number): Bar[] {
  const out: Bar[] = [];
  for (const { input, x, bucket } of bucketed(inputs, scale, minGap)) {
    const bar = out[bucket];
    if (!bar) {
      out.push({ x, id: input.id, count: 1, tokens: input.tokens });
      continue;
    }
    bar.count += 1;
    if (input.tokens !== undefined && (bar.tokens === undefined || input.tokens > bar.tokens)) {
      [bar.tokens, bar.id] = [input.tokens, input.id];
    }
  }
  return out;
}

export function barHolding(
  bars: readonly Bar[],
  inputs: readonly BarInput[],
  id: string | undefined,
  scale: TimeScale,
  minGap: number
): Bar | undefined {
  if (id === undefined) {
    return undefined;
  }
  for (const { input, bucket } of bucketed(inputs, scale, minGap)) {
    if (input.id === id) {
      return bars[bucket];
    }
  }
  return undefined;
}

export function hitTestBar(bars: readonly Bar[], x: number, isMain: boolean, maxGap = 4): string | undefined {
  let best: { id: string; edge: number; center: number } | undefined;
  for (const bar of bars) {
    const [left, right] = isMain ? [bar.x - 1.5, bar.x + 1.5] : [bar.x, bar.x + subBarW(bar)];
    const edge = x < left ? left - x : x > right ? x - right : 0;
    const center = Math.abs((left + right) / 2 - x);
    if (edge <= maxGap && (!best || edge < best.edge || (edge === best.edge && center < best.center))) {
      best = { id: bar.id, edge, center };
    }
  }
  return best?.id;
}

function initLaneDraw(
  lane: TimelineLane,
  byId: ReadonlyMap<string, TraceEvent>,
  posOf: (ts: number, id: string) => number,
  timed: boolean
): LaneDraw {
  const ok = lane.status === "available";
  const isAggregate = (r: { granularity?: string }) => r.granularity === "turn" || r.granularity === "session";
  const reqs =
    ok && lane.requests.some((r) => !isAggregate(r))
      ? lane.requests.filter((r) => !isAggregate(r))
      : ok
        ? lane.requests
        : [];
  const bars = reqs
    .filter((r) => !timed || r.ts > 0)
    .map((r) => ({ ts: posOf(r.ts, r.id), id: r.id, tokens: r.inputTokens }));
  const draw: LaneDraw = { lane, bars, tools: [], prompts: [], failed: [], compactions: [] };
  if (ok) {
    for (const m of lane.markers) {
      if (timed && m.ts <= 0) {
        continue;
      }
      const at = posOf(m.ts, m.eventId);
      if (m.kind === "prompt") {
        draw.prompts.push({ ts: at, id: m.eventId });
      } else if (m.kind === "failed-tool") {
        draw.failed.push({ ts: at, id: m.eventId });
      } else {
        draw.compactions.push({ ts: at, id: m.eventId, preTokens: m.preTokens, postTokens: m.postTokens });
      }
    }
  }
  const spawnTs = lane.spawnEventId ? byId.get(lane.spawnEventId)?.ts : undefined;
  if (lane.spawnEventId && (!timed || (spawnTs !== undefined && spawnTs > 0))) {
    draw.spawn = { ts: posOf(spawnTs ?? 0, lane.spawnEventId), id: lane.spawnEventId };
  }
  return draw;
}

export function timelineData(
  trace: Trace,
  lanes: readonly TimelineLane[],
  byId: ReadonlyMap<string, TraceEvent>
): TimelineData {
  const mainId = mainAgentId(trace);
  const positive = trace.events.filter((e) => Number.isFinite(e.ts) && e.ts > 0);
  const allSentinel = positive.length > 0 && positive.every((e) => e.ts === 1);
  const timed = positive.length > 0 && !allSentinel;
  const orderById = new Map<string, number>();
  trace.events.forEach((e, idx) => {
    if (!orderById.has(e.id)) {
      orderById.set(e.id, idx);
    }
  });
  const posOf = (ts: number, id: string) => (timed ? ts : (orderById.get(id) ?? 0));
  const draws = new Map<string, LaneDraw>();
  for (const lane of lanes) {
    draws.set(lane.id, initLaneDraw(lane, byId, posOf, timed));
  }
  let [start, end] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  trace.events.forEach((e, idx) => {
    if (timed && (!Number.isFinite(e.ts) || e.ts <= 0)) {
      return;
    }
    const at = timed ? e.ts : idx;
    [start, end] = [Math.min(start, at), Math.max(end, at)];
    const draw = draws.get(e.agentId ?? mainId);
    if (draw) {
      [draw.from, draw.to] = [Math.min(draw.from ?? at, at), Math.max(draw.to ?? at, at)];
      if (e.kind === "tool_call") {
        draw.tools.push({ ts: at, id: e.id });
      }
    }
  });
  if (!timed) {
    [start, end] = [0, Math.max(1, trace.events.length - 1)];
  }
  const main = draws.get(mainId) ?? draws.values().next().value!;
  return {
    main,
    subs: lanes.filter((l) => l.id !== main.lane.id).map((l) => draws.get(l.id)!),
    start,
    end,
    top: main.bars.reduce((max, b) => Math.max(max, b.tokens ?? 0), 0),
    timed
  };
}

let canvasCtx: CanvasRenderingContext2D | null | undefined;
const [fontsReady, setFontsReady] = createSignal(0);
if (typeof document !== "undefined" && "fonts" in document) {
  void document.fonts.ready.then(() => setFontsReady((c) => c + 1));
}

export function measureText(text: string, font: string, fallbackPx = 6.6): number {
  fontsReady();
  if (canvasCtx === undefined) {
    canvasCtx = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  }
  if (!canvasCtx) {
    return Array.from(text).length * fallbackPx;
  }
  canvasCtx.font = font;
  return canvasCtx.measureText(text).width;
}

export function fitMeasured(text: string, width: number, measure: (text: string) => number): string {
  if (measure(text) <= width) {
    return text;
  }
  const chars = Array.from(text);
  let [lo, hi] = [0, chars.length];
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(`${chars.slice(0, mid).join("")}…`) <= width) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${chars.slice(0, Math.max(1, lo)).join("")}…`;
}

export const placeLabel = (x: number, width: number, right: number): LabelBox =>
  x + 6 + width <= right
    ? { x: x + 6, width, flipped: false }
    : { x: Math.max(0, x - 6 - width), width, flipped: true };

export function layoutLabels(rules: readonly { x: number; width: number }[], right: number): LabelSlot[] {
  const slots: LabelSlot[] = [];
  let [lastRight, lastBoxed] = [Number.NEGATIVE_INFINITY, -1];
  rules.forEach((rule, index) => {
    const box = placeLabel(rule.x, rule.width, right);
    if (box.x >= lastRight + 4 && (!box.flipped || lastBoxed < 0 || box.x > rules[lastBoxed]!.x)) {
      slots.push({ kind: "boxed", box, more: 0 });
      [lastRight, lastBoxed] = [box.x + box.width, index];
    } else if (lastBoxed >= 0) {
      const target = slots[lastBoxed]!;
      if (target.kind === "boxed") {
        target.more += 1;
      }
      slots.push({ kind: "clustered", clusterOf: lastBoxed });
    } else {
      slots.push({ kind: "unplaced" });
    }
  });
  return slots;
}

export const rovingIndex = (cur: number, key: string, count: number): number | undefined =>
  count === 0
    ? undefined
    : key === "ArrowRight" || key === "ArrowDown"
      ? Math.min(count - 1, cur + 1)
      : key === "ArrowLeft" || key === "ArrowUp"
        ? Math.max(0, cur - 1)
        : key === "Home"
          ? 0
          : key === "End"
            ? count - 1
            : undefined;
