import type { KeyboardEvent } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import { cx } from "@/lib/cva.ts";
import { formatMilestoneReadout, type SessionMilestone } from "./session-shape.ts";

type WakeControlsProps = {
  locale: Locale;
  t: Dictionary;
  milestones: SessionMilestone[];
  milestoneIndex: number;
  playing: boolean;
  reducedMotion: boolean;
  announcement: string;
  onSelect: (index: number) => void;
  onTogglePlay: () => void;
  onFocusChange: (focused: boolean) => void;
};

const ICON_BTN =
  "inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:border-input hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none";

export function WakeControls({
  locale,
  t,
  milestones,
  milestoneIndex,
  playing,
  reducedMotion,
  announcement,
  onSelect,
  onTogglePlay,
  onFocusChange
}: WakeControlsProps) {
  const scene = t.hero.scene;
  const active = milestones[milestoneIndex] ?? milestones[0]!;
  const laneLabels = { mainLane: scene.mainLane, subagentLane: scene.subagentLane };
  const readout = formatMilestoneReadout(active, locale, laneLabels);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onSelect((milestoneIndex - 1 + milestones.length) % milestones.length);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onSelect((milestoneIndex + 1) % milestones.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      onSelect(0);
    } else if (e.key === "End") {
      e.preventDefault();
      onSelect(milestones.length - 1);
    }
  };

  const stepIcon = (d: string) => (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );

  return (
    <div
      className="mt-3 rounded-lg border border-border bg-secondary/75 px-3 py-2.5"
      onFocus={() => onFocusChange(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          onFocusChange(false);
        }
      }}
      onKeyDown={onKeyDown}
      role="group"
      aria-label={scene.milestonesLabel}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[12px] text-foreground tabular-nums">{readout}</p>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={ICON_BTN}
            aria-label={scene.previousMilestone}
            onClick={() => onSelect((milestoneIndex - 1 + milestones.length) % milestones.length)}
          >
            {stepIcon("M15 18l-6-6 6-6")}
          </button>
          {reducedMotion ? null : (
            <button
              type="button"
              className={ICON_BTN}
              aria-label={playing ? scene.pauseTimeline : scene.playTimeline}
              onClick={onTogglePlay}
            >
              {playing ? (
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M8 6v12M16 6v12" />
                </svg>
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M7 5.5l12 6.5-12 6.5z" />
                </svg>
              )}
            </button>
          )}
          <button
            type="button"
            className={ICON_BTN}
            aria-label={scene.nextMilestone}
            onClick={() => onSelect((milestoneIndex + 1) % milestones.length)}
          >
            {stepIcon("M9 18l6-6-6-6")}
          </button>
        </div>
      </div>
      <div className="mt-2.5 flex items-center gap-1.5">
        {milestones.map((m) => {
          const isActive = m.index === milestoneIndex;
          const shortLabel = scene.milestoneLabels[m.index] ?? "";
          const fullLabel = formatMilestoneReadout(m, locale, laneLabels);
          const colorCls = m.lane === "subagent" ? "bg-kind-subagent" : "bg-kind-request";
          return (
            <button
              key={m.index}
              type="button"
              aria-pressed={isActive}
              aria-label={`${shortLabel}: ${fullLabel}`}
              title={`${shortLabel}: ${fullLabel}`}
              onClick={() => onSelect(m.index)}
              className={cx(
                "flex h-6 flex-1 cursor-pointer items-center justify-center rounded-sm transition-colors focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none",
                isActive ? "bg-background ring-1 ring-input" : "hover:bg-background/70"
              )}
            >
              <span
                className={cx(
                  "h-1.5 rounded-full transition-all duration-200",
                  isActive ? cx("w-5", colorCls) : "w-1.5 bg-subtle/55"
                )}
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
