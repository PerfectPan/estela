import type { ReactNode } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { SessionShape } from "@/scene/session-shape.ts";
import { BottlenecksFigure } from "./bottlenecks-figure.tsx";
import { CompactionFigure } from "./compaction-figure.tsx";
import { CompareFigure } from "./compare-figure.tsx";
import { FindFigure } from "./find-figure.tsx";
import { LanesFigure } from "./lanes-figure.tsx";
import { SawFigure } from "./saw-figure.tsx";
import { SearchFigure } from "./search-figure.tsx";
import { TokensFigure } from "./tokens-figure.tsx";

/** Renders the card figure for capability `id`. `saw` uses equal-width slots (never estimated per-slot token splits). */
export function AnswerFigure({ id, shape, t }: { id: string; shape: SessionShape; t: Dictionary }): ReactNode {
  const f = t.answers.figure;
  switch (id) {
    case "saw":
      return <SawFigure f={f} />;
    case "search":
      return <SearchFigure f={f} />;
    case "find":
      return <FindFigure f={f} shape={shape} />;
    case "compaction":
      return <CompactionFigure f={f} shape={shape} />;
    case "tokens":
      return <TokensFigure f={f} shape={shape} />;
    case "bottlenecks":
      return <BottlenecksFigure f={f} />;
    case "compare":
      return <CompareFigure f={f} />;
    case "lanes":
      return <LanesFigure f={f} shape={shape} />;
    default:
      return null;
  }
}
