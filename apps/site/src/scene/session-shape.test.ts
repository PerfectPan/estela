import { describe, expect, it } from "vite-plus/test";
import { compactTokens, sessionShape } from "./session-shape.ts";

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

  it("starts subagent lanes after spawn and selects a request after compaction", () => {
    for (const lane of shape.lanes) {
      expect(lane.bars[0]!.step).toBeGreaterThan(lane.spawnStep);
    }
    expect(shape.selected).toBeGreaterThan(shape.compaction.step);
    expect(shape.main.some((b) => b.step === shape.selected)).toBe(true);
  });
});

describe("compactTokens", () => {
  it("rounds to thousands", () => {
    expect(compactTokens(168_412)).toBe("168k");
    expect(compactTokens(41_500)).toBe("42k");
  });
});
