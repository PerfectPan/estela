function findScrollAncestor(start: HTMLElement): HTMLElement | undefined {
  for (let cur = start.parentElement; cur; cur = cur.parentElement) {
    const overflowY = getComputedStyle(cur).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") {
      return cur;
    }
  }
  return undefined;
}

const isOverlay = (pos: string): boolean => pos === "sticky" || pos === "absolute" || pos === "fixed";

/** Sizes the wrapper to its nearest vertically scrollable ancestor minus bottom-docked overlay siblings. */
export function observeViewHeight(wrapper: HTMLElement): () => void {
  const scroller = findScrollAncestor(wrapper);
  if (!scroller || typeof ResizeObserver === "undefined") {
    return () => {};
  }
  const observed = new Set<Element>();
  let resizeObserver: ResizeObserver | undefined;

  const syncHeight = (): void => {
    const scrollerRect = scroller.getBoundingClientRect();
    const current = new Set<Element>();
    let overlayHeight = 0;
    for (const child of Array.from(scroller.children)) {
      if (child.contains(wrapper) || !isOverlay(getComputedStyle(child).position)) {
        continue;
      }
      current.add(child);
      if (!observed.has(child)) {
        observed.add(child);
        resizeObserver?.observe(child);
      }
      const rect = child.getBoundingClientRect();
      if (rect.height > 0 && rect.top > scrollerRect.top && rect.top < scrollerRect.bottom) {
        overlayHeight = Math.max(overlayHeight, Math.ceil(scrollerRect.bottom - rect.top));
      }
    }
    for (const stale of Array.from(observed)) {
      if (!current.has(stale)) {
        observed.delete(stale);
        resizeObserver?.unobserve(stale);
      }
    }
    const target = Math.floor(scroller.clientHeight - overlayHeight);
    if (target > 0) {
      wrapper.style.height = `${target}px`;
    }
  };

  resizeObserver = new ResizeObserver(syncHeight);
  resizeObserver.observe(scroller);
  const mutationObserver = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(syncHeight);
  mutationObserver?.observe(scroller, { childList: true });
  syncHeight();

  return () => {
    resizeObserver.disconnect();
    observed.clear();
    mutationObserver?.disconnect();
    wrapper.style.height = "";
  };
}
