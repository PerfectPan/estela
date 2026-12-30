import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import { useLanguage } from "@/hooks/use-language.ts";
import { cx } from "@/lib/cva.ts";
import type { AnchorId, WakeRendererHandle } from "./wake-renderer.ts";
import {
  DEFAULT_MILESTONE_INDEX,
  formatCompactionSummary,
  formatMilestoneReadout,
  MILESTONE_ORDER,
  type SessionMilestone,
  sessionMilestones,
  sessionShape
} from "./session-shape.ts";
import { WakeControls } from "./wake-controls.tsx";
import { WakeFallback } from "./wake-fallback.tsx";

const BADGE =
  "block -translate-x-1/2 -translate-y-full rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] whitespace-nowrap shadow-xs sm:px-2 sm:py-1 sm:text-[11px]";
const FALLBACK_CLS = "scene-fade absolute inset-x-[3%] top-[6%] bottom-[2%] h-auto w-[94%]";
const AUTOPLAY_SEQUENCE = [...MILESTONE_ORDER, DEFAULT_MILESTONE_INDEX] as const;
const STEP_MS = 1400;
const INITIAL_DELAY_MS = 850;
const BADGE_IDS: readonly AnchorId[] = ["context", "compaction", "lane", "selected"];

function useReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(motion.matches);
    sync();
    motion.addEventListener("change", sync);
    return () => motion.removeEventListener("change", sync);
  }, []);
  return reducedMotion;
}

function useStageVisibility(stageRef: RefObject<HTMLDivElement | null>) {
  const [inView, setInView] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const onVisibility = () => setTabVisible(document.visibilityState === "visible");
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    const observer = new IntersectionObserver((entries) => {
      setInView(entries.some((entry) => entry.isIntersecting));
    });
    observer.observe(stage);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      observer.disconnect();
    };
  }, [stageRef]);
  return { inView, tabVisible };
}

function useWakePlayback(opts: {
  active: boolean;
  reducedMotion: boolean;
  inView: boolean;
  tabVisible: boolean;
  hovered: boolean;
  focused: boolean;
  milestones: SessionMilestone[];
  locale: Locale;
  laneLabels: { mainLane: string; subagentLane: string };
}) {
  const { active, reducedMotion, inView, tabVisible, hovered, focused, milestones, locale, laneLabels } = opts;
  const [milestoneIndex, setMilestoneIndex] = useState(DEFAULT_MILESTONE_INDEX);
  const [announcement, setAnnouncement] = useState("");
  const [playMode, setPlayMode] = useState<"auto" | "manual" | null>(null);
  const [userPaused, setUserPaused] = useState(false);
  const [passDone, setPassDone] = useState(false);
  const seqCursorRef = useRef(0);
  const startedRef = useRef(false);
  const playing = playMode !== null;

  // Start at most one calm autoplay pass when visible, motion allowed, and user hasn't paused/interacted.
  useEffect(() => {
    if (
      !active ||
      reducedMotion ||
      !inView ||
      !tabVisible ||
      hovered ||
      focused ||
      userPaused ||
      passDone ||
      startedRef.current
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      startedRef.current = true;
      seqCursorRef.current = 0;
      setMilestoneIndex(AUTOPLAY_SEQUENCE[0]!);
      setPlayMode("auto");
    }, INITIAL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [active, focused, hovered, inView, passDone, reducedMotion, tabVisible, userPaused]);

  // Pause passive autoplay on hover/focus; manual playback stays active until hidden, offscreen, or reduced-motion.
  useEffect(() => {
    if (!playMode) {
      return;
    }
    const blockedByVisibility = !active || reducedMotion || !inView || !tabVisible;
    const blockedByInteraction = playMode === "auto" && (hovered || focused);
    if (blockedByVisibility || blockedByInteraction) {
      setPlayMode(null);
    }
  }, [active, focused, hovered, inView, playMode, reducedMotion, tabVisible]);

  useEffect(() => {
    if (!playing) {
      return;
    }
    const timer = window.setTimeout(() => {
      const nextCursor = seqCursorRef.current + 1;
      if (nextCursor >= AUTOPLAY_SEQUENCE.length) {
        setPlayMode(null);
        setPassDone(true);
        return;
      }
      seqCursorRef.current = nextCursor;
      setMilestoneIndex(AUTOPLAY_SEQUENCE[nextCursor]!);
    }, STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, milestoneIndex]);

  const handleSelect = useCallback(
    (index: number) => {
      const next = Math.min(Math.max(index, 0), milestones.length - 1);
      setMilestoneIndex(next);
      setPlayMode(null);
      setUserPaused(true);
      setPassDone(true);
      setAnnouncement(formatMilestoneReadout(milestones[next]!, locale, laneLabels));
    },
    [laneLabels, locale, milestones]
  );

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      setPlayMode(null);
      setUserPaused(true);
      return;
    }
    if (reducedMotion) {
      return;
    }
    setUserPaused(false);
    setPassDone(false);
    const wasStarted = startedRef.current;
    startedRef.current = true;
    if (!wasStarted || seqCursorRef.current >= AUTOPLAY_SEQUENCE.length - 1 || passDone) {
      seqCursorRef.current = 0;
      setMilestoneIndex(AUTOPLAY_SEQUENCE[0]!);
    }
    setPlayMode("manual");
  }, [laneLabels, locale, milestoneIndex, milestones, passDone, playing, reducedMotion]);

  return { milestoneIndex, announcement, playing, handleSelect, handleTogglePlay };
}

const BADGE_ORDER: readonly AnchorId[] = ["selected", "compaction", "context", "lane"];

function layoutBadges(opts: {
  points: Record<AnchorId, { x: number; y: number }>;
  labels: Partial<Record<AnchorId, HTMLSpanElement | null>>;
  badgeSizes: Record<AnchorId, { halfW: number; h: number }>;
  hostW: number;
  hostH: number;
  pad: number;
}) {
  const { points, labels, badgeSizes, hostW, hostH, pad } = opts;
  const placed: { left: number; top: number; right: number; bottom: number }[] = [];
  const gap = 6;
  const collides = (a: { left: number; top: number; right: number; bottom: number }) =>
    placed.some(
      (b) => a.left < b.right + gap && a.right + gap > b.left && a.top < b.bottom + gap && a.bottom + gap > b.top
    );
  for (const id of BADGE_ORDER) {
    const el = labels[id];
    if (!el) {
      continue;
    }
    const pt = points[id];
    const { halfW, h } = badgeSizes[id];
    const x =
      halfW > 0 && hostW > halfW * 2 + pad * 2 ? Math.min(Math.max(pt.x, halfW + pad), hostW - halfW - pad) : hostW / 2;
    const clampY = (val: number) =>
      h > 0 && hostH > h + pad * 2 ? Math.min(Math.max(val, h + pad), hostH - pad) : val;
    let y = clampY(pt.y);
    let box = { left: x - halfW, top: y - h, right: x + halfW, bottom: y };
    if (h > 0 && halfW > 0) {
      const offsets =
        id === "lane"
          ? [0, h + gap]
          : id === "context"
            ? [0, -(h + gap)]
            : [0, -(h + gap), h + gap, -(h + gap) * 2, (h + gap) * 2];
      const fit = offsets.find((dy) => {
        const cy = clampY(pt.y + dy);
        return !collides({ left: x - halfW, top: cy - h, right: x + halfW, bottom: cy });
      });
      if (fit === undefined && (id === "context" || id === "lane")) {
        el.style.opacity = "0";
        continue;
      }
      if (fit !== undefined) {
        y = clampY(pt.y + fit);
        box = { left: x - halfW, top: y - h, right: x + halfW, bottom: y };
      }
    }
    el.style.opacity = "";
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    placed.push(box);
  }
}

export function WakeScene({ locale, t, className }: { locale: Locale; t: Dictionary; className?: string }) {
  const active = useLanguage().lang === locale;
  const shape = useMemo(() => sessionShape(), []);
  const milestones = useMemo(() => sessionMilestones(shape), [shape]);
  const [live, setLive] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<WakeRendererHandle | undefined>(undefined);
  const measureBadgesRef = useRef<(() => void) | undefined>(undefined);
  const labels = useRef<Partial<Record<AnchorId, HTMLSpanElement | null>>>({});

  const reducedMotion = useReducedMotion();
  const { inView, tabVisible } = useStageVisibility(stageRef);
  const s = t.hero.scene;
  const laneLabels = useMemo(
    () => ({ mainLane: s.mainLane, subagentLane: s.subagentLane }),
    [s.mainLane, s.subagentLane]
  );
  const { milestoneIndex, announcement, playing, handleSelect, handleTogglePlay } = useWakePlayback({
    active,
    reducedMotion,
    inView,
    tabVisible,
    hovered,
    focused,
    milestones,
    locale,
    laneLabels
  });

  const current = milestones[milestoneIndex] ?? milestones[0]!;
  const comp = formatCompactionSummary(shape.compaction, locale, s.compaction);
  const selectedBadge = `${current.lane === "main" ? s.mainLane : `${s.subagentLane} ${current.laneIndex + 1}`} · #${current.requestOrdinal}`;
  const notes: [AnchorId, string, string][] = [
    ["context", s.context, "text-muted-foreground"],
    ["compaction", comp, "text-foreground"],
    ["lane", s.lane, "text-lane-link"],
    ["selected", selectedBadge, "text-link"]
  ];

  const milestoneIndexRef = useRef(milestoneIndex);
  milestoneIndexRef.current = milestoneIndex;

  useEffect(() => {
    rendererRef.current?.setMilestone(milestoneIndex);
  }, [milestoneIndex]);

  useEffect(() => {
    if (!active || reducedMotion) {
      rendererRef.current?.dispose();
      rendererRef.current = undefined;
      setLive(false);
      return;
    }
    const [stage, canvas] = [stageRef.current, canvasRef.current];
    if (!stage || !canvas) {
      return;
    }
    let cancelled = false;
    let [hostW, hostH] = [1, 1];
    const pad = 8;
    const badgeSizes: Record<AnchorId, { halfW: number; h: number }> = {
      context: { halfW: 0, h: 0 },
      compaction: { halfW: 0, h: 0 },
      lane: { halfW: 0, h: 0 },
      selected: { halfW: 0, h: 0 }
    };
    const measureBadges = () => {
      hostW = stage.clientWidth;
      hostH = stage.clientHeight;
      for (const id of BADGE_IDS) {
        const el = labels.current[id];
        if (el) {
          badgeSizes[id] = { halfW: el.offsetWidth / 2, h: el.offsetHeight };
        }
      }
    };
    const stop = () => {
      cancelled = true;
      rendererRef.current?.dispose();
      rendererRef.current = undefined;
      setLive(false);
    };
    const ro = new ResizeObserver(measureBadges);
    ro.observe(stage);
    measureBadgesRef.current = measureBadges;
    measureBadges();
    void document.fonts.ready.then(() => {
      if (!cancelled) {
        measureBadges();
      }
    });

    void import("./wake-renderer.ts").then(({ createWakeRenderer }) => {
      if (cancelled) {
        return;
      }
      measureBadges();
      const onAnchors = (points: Record<AnchorId, { x: number; y: number }>) =>
        layoutBadges({ points, labels: labels.current, badgeSizes, hostW, hostH, pad });
      const handle = createWakeRenderer({
        canvas,
        host: stage,
        shape,
        milestones,
        initialMilestone: milestoneIndexRef.current,
        onAnchors,
        onReady: () => {
          measureBadges();
          setLive(true);
        },
        onLost: stop
      });
      if (handle) {
        rendererRef.current = handle;
        handle.setMilestone(milestoneIndexRef.current);
      }
    });
    return () => {
      ro.disconnect();
      measureBadgesRef.current = undefined;
      stop();
    };
  }, [active, milestones, reducedMotion, shape]);

  useEffect(() => {
    measureBadgesRef.current?.();
  }, [live, selectedBadge, comp]);

  const setRef = (id: AnchorId) => (el: HTMLSpanElement | null) => void (labels.current[id] = el);
  return (
    <div
      className={cx("relative", className)}
      data-scene={live ? "webgl" : "static"}
      data-milestone={milestoneIndex}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <div ref={stageRef} className="relative h-[320px] w-full sm:h-[380px] lg:h-[420px] xl:h-[470px]">
        <WakeFallback
          locale={locale}
          shape={shape}
          milestones={milestones}
          milestoneIndex={milestoneIndex}
          t={t}
          onSelectMilestone={handleSelect}
          className={cx(FALLBACK_CLS, live ? "pointer-events-none opacity-0" : "opacity-100")}
        />
        <canvas
          key={active && !reducedMotion ? "active" : "idle"}
          ref={canvasRef}
          className={cx(
            "scene-fade pointer-events-none absolute inset-0 size-full",
            live ? "opacity-100" : "opacity-0"
          )}
          aria-hidden="true"
        />
        <div className={cx("scene-fade pointer-events-none absolute inset-0", live ? "opacity-100" : "opacity-0")}>
          {notes.map(([id, text, tone]) => (
            <span
              key={id}
              ref={setRef(id)}
              className={cx("absolute top-0 left-0", live && "will-change-transform")}
              aria-hidden="true"
            >
              <span className={cx(BADGE, tone)}>{text}</span>
            </span>
          ))}
        </div>
      </div>
      <WakeControls
        locale={locale}
        t={t}
        milestones={milestones}
        milestoneIndex={milestoneIndex}
        playing={playing}
        reducedMotion={reducedMotion}
        announcement={announcement}
        onSelect={handleSelect}
        onTogglePlay={handleTogglePlay}
        onFocusChange={setFocused}
      />
    </div>
  );
}
