import { useEffect, useMemo, useRef, useState } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import { useLanguage } from "@/hooks/use-language.ts";
import { cx } from "@/lib/cva.ts";
import type { AnchorId } from "./wake-renderer.ts";
import { compactTokens, sessionShape } from "./session-shape.ts";
import { WakeFallback } from "./wake-fallback.tsx";

const BADGE =
  "block -translate-x-1/2 -translate-y-full rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] whitespace-nowrap shadow-xs sm:px-2 sm:py-1 sm:text-[11px]";
const FALLBACK_CLS = "scene-fade absolute inset-x-[4%] top-[12%] bottom-[6%] h-auto w-[92%]";

export function WakeScene({ locale, t, className }: { locale: Locale; t: Dictionary; className?: string }) {
  const active = useLanguage().lang === locale;
  const shape = useMemo(() => sessionShape(), []);
  const [live, setLive] = useState(false);
  const labels = useRef<Partial<Record<AnchorId, HTMLSpanElement | null>>>({});
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const s = t.hero.scene;
  const comp = `${s.compaction} · ${compactTokens(shape.compaction.before)} → ${compactTokens(shape.compaction.after)}`;
  const notes: [AnchorId, string, string][] = [
    ["context", s.context, "text-muted-foreground"],
    ["compaction", comp, "text-foreground"],
    ["lane", s.lane, "text-lane-link"],
    ["selected", s.selected, "text-link"]
  ];

  useEffect(() => {
    if (!active) {
      setLive(false);
      return;
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let dispose: (() => void) | undefined;
    let cancelled = false;
    const stop = () => {
      cancelled = true;
      dispose?.();
      dispose = undefined;
      setLive(false);
    };
    const onMotion = () => {
      if (motion.matches) {
        stop();
      }
    };
    motion.addEventListener("change", onMotion);
    const [host, canvas] = [hostRef.current, canvasRef.current];
    if (!motion.matches && host && canvas) {
      void import("./wake-renderer.ts").then(({ ANCHOR_IDS, createWakeRenderer }) => {
        if (cancelled) {
          return;
        }
        const onAnchors = (points: Record<AnchorId, { x: number; y: number }>) => {
          const [hostW, hostH, pad] = [host.clientWidth, host.clientHeight, 8];
          for (const id of ANCHOR_IDS) {
            const [el, pt] = [labels.current[id], points[id]];
            if (el) {
              const halfW = el.offsetWidth / 2;
              const h = el.offsetHeight;
              const x =
                halfW > 0 && hostW > halfW * 2 + pad * 2
                  ? Math.min(Math.max(pt.x, halfW + pad), hostW - halfW - pad)
                  : pt.x;
              const y = h > 0 && hostH > h + pad * 2 ? Math.min(Math.max(pt.y, h + pad), hostH - pad) : pt.y;
              el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
            }
          }
        };
        dispose = createWakeRenderer({
          canvas,
          host,
          shape,
          onAnchors,
          onReady: () => setLive(true),
          onLost: stop
        })?.dispose;
      });
    }
    return () => {
      motion.removeEventListener("change", onMotion);
      stop();
    };
  }, [active, shape]);

  const vis = (on: boolean) => (on ? "opacity-100" : "opacity-0");
  const setRef = (id: AnchorId) => (el: HTMLSpanElement | null) => void (labels.current[id] = el);
  return (
    <div ref={hostRef} className={cx("relative", className)} data-scene={live ? "webgl" : "static"}>
      <WakeFallback shape={shape} t={t} className={cx(FALLBACK_CLS, vis(!live))} />
      <canvas
        key={active ? "active" : "idle"}
        ref={canvasRef}
        className={cx("scene-fade absolute inset-0 size-full", vis(live))}
        aria-hidden="true"
      />
      <div className={cx("scene-fade pointer-events-none absolute inset-0", vis(live))}>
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
  );
}
