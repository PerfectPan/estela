import { describe, expect, it } from "vite-plus/test";
import {
  compactTokens,
  DEFAULT_MILESTONE_INDEX,
  formatCompactionSummary,
  formatMilestoneReadout,
  sessionMilestones,
  sessionShape
} from "./session-shape.ts";

describe("sessionShape", () => {
  const shape = sessionShape();

  it("is deterministic across calls", () => {
    expect(sessionShape()).toEqual(shape);
  });

  it("grows context until compaction, cuts it, and marks pre-compaction bars shadowed", () => {
    const before = shape.main.filter((b) => b.step < shape.compaction.step);
    const after = shape.main.filter((b) => b.step > shape.compaction.step);
    for (const run of [before, after]) {
      for (let i = 1; i < run.length; i++) {
        expect(run[i]!.tokens).toBeGreaterThan(run[i - 1]!.tokens);
      }
    }
    expect(before.at(-1)!.tokens).toBe(shape.compaction.before);
    expect(after[0]!.tokens).toBe(shape.compaction.after);
    expect(shape.compaction.after).toBeLessThan(shape.compaction.before / 2);
    expect(shape.main.every((b) => b.shadowed === b.step < shape.compaction.step)).toBe(true);
  });

  it("starts subagent lanes after spawn and selects the post-compaction request", () => {
    for (const lane of shape.lanes) {
      expect(lane.bars[0]!.step).toBeGreaterThan(lane.spawnStep);
    }
    expect(shape.selected).toBe(22);
    expect(shape.selected).toBeGreaterThan(shape.compaction.step);
    expect(shape.main.some((b) => b.step === shape.selected)).toBe(true);
  });
});

describe("sessionMilestones", () => {
  const shape = sessionShape();
  const milestones = sessionMilestones(shape);

  it("derives the six exact milestones from the seeded shape", () => {
    expect(milestones).toHaveLength(6);
    expect(milestones.map((m) => [m.lane, m.laneIndex, m.requestOrdinal, m.tokens])).toEqual([
      ["main", 0, 1, 16_400],
      ["subagent", 0, 1, 9_200],
      ["main", 0, 22, 231_105],
      ["main", 0, 23, 41_800],
      ["subagent", 1, 1, 7_600],
      ["main", 0, 36, 104_797]
    ]);
    expect(milestones[1]!.spawnStep).toBe(7);
    expect(shape.main[7]!.tokens).toBe(81_094);
    expect(milestones[DEFAULT_MILESTONE_INDEX]!.requestOrdinal).toBe(23);
    expect(milestones[DEFAULT_MILESTONE_INDEX]!.tokens).toBe(41_800);
  });

  it("formats readouts and compaction summaries in both locales", () => {
    const req23 = milestones[DEFAULT_MILESTONE_INDEX]!;
    expect(formatMilestoneReadout(req23, "en", { mainLane: "Main agent", subagentLane: "Subagent" })).toBe(
      "Main agent · Request 23 · 41,800 input tokens"
    );
    expect(formatMilestoneReadout(req23, "zh-CN", { mainLane: "主代理", subagentLane: "子代理" })).toBe(
      "主代理 · 第 23 次请求 · 输入 41,800 个 Token"
    );
    expect(formatCompactionSummary(shape.compaction, "en", "Compaction")).toBe("Compaction · 231k → 42k input tokens");
    expect(formatCompactionSummary(shape.compaction, "zh-CN", "上下文压缩")).toBe(
      "上下文压缩 · 输入从 23.1 万降至 4.2 万个 Token"
    );
  });
});

describe("compactTokens", () => {
  it("rounds to thousands", () => {
    expect(compactTokens(168_412)).toBe("168k");
    expect(compactTokens(41_500)).toBe("42k");
  });
});
