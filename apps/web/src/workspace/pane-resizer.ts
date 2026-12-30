import { createSignal } from "solid-js";

export function trackPointerDrag(
  target: Element,
  event: PointerEvent,
  onMove: (move: Event) => void,
  onEnd: () => void
): void {
  target.setPointerCapture(event.pointerId);
  let done = false;
  const end = () => {
    if (done) {
      return;
    }
    done = true;
    target.removeEventListener("pointermove", onMove);
    target.removeEventListener("pointerup", end);
    target.removeEventListener("pointercancel", end);
    target.removeEventListener("lostpointercapture", end);
    onEnd();
  };
  target.addEventListener("pointermove", onMove);
  target.addEventListener("pointerup", end);
  target.addEventListener("pointercancel", end);
  target.addEventListener("lostpointercapture", end);
}

export function fitSubLanes<T>(
  all: readonly T[],
  customHeight: number | undefined,
  maxDragH: number,
  defaultMax: number,
  overhead: number,
  laneStep: number
): readonly T[] {
  if (customHeight === undefined) {
    return all.slice(0, defaultMax);
  }
  if (customHeight >= maxDragH - 16) {
    return all;
  }
  const fitRows = Math.max(0, Math.floor((customHeight - overhead) / laneStep));
  const maxSubs = all.length <= fitRows ? all.length : Math.max(0, fitRows - 1);
  return all.slice(0, maxSubs);
}

export function createTimelineResizer(ctx: {
  open: () => boolean;
  section: () => HTMLElement | undefined;
  host: () => HTMLDivElement | undefined;
  fallbackHeight: () => number;
  contentMaxHeight: () => number;
  laneStep: number;
}) {
  const [customHeight, setCustomHeight] = createSignal<number | undefined>(undefined);
  const [bnHeight, setBnHeight] = createSignal<number | undefined>(undefined);
  const [resizing, setResizing] = createSignal(false);
  const maxDragH = () => {
    const parentH = ctx.section()?.parentElement?.clientHeight ?? 0;
    const viewportCap = parentH > 0 ? Math.max(220, Math.round(parentH * 0.72)) : 560;
    return ctx.open() ? viewportCap : Math.max(96, Math.min(viewportCap, ctx.contentMaxHeight()));
  };
  const clampH = (val: number) => Math.max(96, Math.min(maxDragH(), Math.round(val)));
  const setCurH = (val: number | undefined) => (ctx.open() ? setBnHeight(val) : setCustomHeight(val));
  const curBaseH = (saved: number | undefined, el: Element | undefined) =>
    saved ?? el?.clientHeight ?? ctx.fallbackHeight();
  const onResizeDown = (e: PointerEvent) => {
    if (e.button !== 0 || !(e.currentTarget instanceof Element)) {
      return;
    }
    const startY = e.clientY;
    const baseH = (ctx.open() ? ctx.section()?.clientHeight : ctx.host()?.clientHeight) ?? ctx.fallbackHeight();
    setResizing(true);
    trackPointerDrag(
      e.currentTarget,
      e,
      (move) => {
        if (move instanceof PointerEvent) {
          setCurH(clampH(baseH + move.clientY - startY));
        }
      },
      () => setResizing(false)
    );
  };
  const onResizeKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      setCurH(undefined);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const baseH = ctx.open() ? curBaseH(bnHeight(), ctx.section()) : curBaseH(customHeight(), ctx.host());
      setCurH(clampH(baseH + (e.key === "ArrowDown" ? ctx.laneStep : -ctx.laneStep)));
    }
  };
  return { customHeight, bnHeight, resizing, maxDragH, reset: () => setCurH(undefined), onResizeDown, onResizeKey };
}
