import { describe, expect, it } from "vite-plus/test";
import { LAYOUT, axisTop } from "./model/timeline-model.ts";
import { fitSubLanes } from "./pane-resizer.ts";

describe("fitSubLanes", () => {
  const lanes = Array.from({ length: 10 }, (_, i) => i);
  const overhead = LAYOUT.firstLane + 36 - LAYOUT.laneStep;
  const maxDragH = axisTop(lanes.length, false) + 22;

  it("reveals one more lane per ArrowDown step and collapses at most one lane when shrunk by 1px", () => {
    const defaultH = axisTop(LAYOUT.maxSubLanes, true) + 22;
    expect(fitSubLanes(lanes, undefined, maxDragH, LAYOUT.maxSubLanes, overhead, LAYOUT.laneStep)).toHaveLength(6);
    expect(fitSubLanes(lanes, defaultH, maxDragH, LAYOUT.maxSubLanes, overhead, LAYOUT.laneStep)).toHaveLength(6);
    expect(
      fitSubLanes(lanes, defaultH + LAYOUT.laneStep, maxDragH, LAYOUT.maxSubLanes, overhead, LAYOUT.laneStep)
    ).toHaveLength(7);
    expect(fitSubLanes(lanes, defaultH - 1, maxDragH, LAYOUT.maxSubLanes, overhead, LAYOUT.laneStep)).toHaveLength(5);
    expect(fitSubLanes(lanes, maxDragH, maxDragH, LAYOUT.maxSubLanes, overhead, LAYOUT.laneStep)).toHaveLength(10);
  });
});
