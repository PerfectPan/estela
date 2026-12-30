import { type RefObject, useEffect } from "react";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

export function useLandingReveal(rootRef: RefObject<HTMLDivElement | null>, active: boolean): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !active) {
      return;
    }
    const items = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));
    const revealAll = () => {
      for (const el of items) {
        el.dataset.revealState = "shown";
      }
    };
    const motion = window.matchMedia(REDUCED_QUERY);
    if (motion.matches) {
      root.dataset.heroReady = "false";
      revealAll();
      return;
    }
    // Reset hero entrance on locale switch so toggling EN <-> zh-CN replays the crisp arrival.
    root.dataset.heroReady = "false";
    const raf = window.requestAnimationFrame(() => {
      root.dataset.heroReady = "true";
    });
    const cutoff = window.innerHeight * 0.94;
    const pending: HTMLElement[] = [];
    for (const el of items) {
      if (el.getBoundingClientRect().top <= cutoff) {
        el.dataset.revealState = "shown";
      } else {
        el.dataset.revealState = "pending";
        pending.push(el);
      }
    }
    const observer =
      pending.length > 0
        ? new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (entry.isIntersecting && entry.target instanceof HTMLElement) {
                  entry.target.dataset.revealState = "shown";
                  observer?.unobserve(entry.target);
                }
              }
            },
            { threshold: 0.08, rootMargin: "0px 0px -36px 0px" }
          )
        : undefined;
    for (const el of pending) {
      observer?.observe(el);
    }
    const onMotionChange = () => {
      if (motion.matches) {
        root.dataset.heroReady = "false";
        revealAll();
        observer?.disconnect();
      }
    };
    motion.addEventListener("change", onMotionChange);
    return () => {
      window.cancelAnimationFrame(raf);
      observer?.disconnect();
      motion.removeEventListener("change", onMotionChange);
    };
  }, [rootRef, active]);
}
