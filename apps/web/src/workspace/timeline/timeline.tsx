import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { dur, num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { elRef } from "@/lib/format.ts";
import { Bottlenecks } from "../bottlenecks/panel.tsx";
import * as tm from "../model/timeline-model.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";
import { BrushHandle, type BrushEdge } from "./brush-handle.tsx";
import { CompactionLayer } from "./compaction-layer.tsx";
import { MainLane } from "./main-lane.tsx";
import { SearchMarks } from "./search-marks.tsx";
import { SubLane } from "./sub-lane.tsx";
import { TimelineAxis } from "./timeline-axis.tsx";
import { TimelineHeader } from "./timeline-header.tsx";

const L = tm.LAYOUT;

const labelFont = (el?: Element) =>
  typeof document === "undefined"
    ? "12px sans-serif"
    : `12px ${getComputedStyle(el?.isConnected ? el : document.body).fontFamily}`;

function trackDrag(target: Element, event: PointerEvent, onMove: (move: Event) => void, onEnd: () => void): void {
  target.setPointerCapture(event.pointerId);
  const end = () => {
    target.removeEventListener("pointermove", onMove);
    target.removeEventListener("pointerup", end);
    target.removeEventListener("pointercancel", end);
    onEnd();
  };
  target.addEventListener("pointermove", onMove);
  target.addEventListener("pointerup", end);
  target.addEventListener("pointercancel", end);
}

function nearestRequestBar(lane: tm.LaneDraw, scale: tm.TimeScale, x: number): string | undefined {
  let best: { id: string; gap: number } | undefined;
  for (const bar of lane.bars) {
    const gap = Math.abs(tm.xOf(scale, bar.ts) - x);
    if (gap <= 4 && (!best || gap < best.gap)) {
      best = { id: bar.id, gap };
    }
  }
  return best?.id;
}

function nextHandleRange(
  edge: BrushEdge,
  cur: tm.TimeRange,
  scale: tm.TimeScale,
  e: KeyboardEvent
): tm.TimeRange | undefined {
  return e.key === "ArrowLeft" || e.key === "ArrowDown"
    ? tm.stepEdge(cur, edge, -1, e.shiftKey, scale)
    : e.key === "ArrowRight" || e.key === "ArrowUp"
      ? tm.stepEdge(cur, edge, 1, e.shiftKey, scale)
      : e.key === "Home"
        ? tm.edgeTo(cur, edge, "start", scale)
        : e.key === "End"
          ? tm.edgeTo(cur, edge, "end", scale)
          : undefined;
}

function createTimelineInteraction(ctx: {
  state: WorkspaceState;
  svg: () => SVGSVGElement | undefined;
  scale: () => tm.TimeScale;
  range: () => tm.TimeRange | undefined;
  edges: () => tm.TimeRange;
  laneAt: (y: number) => tm.LaneDraw | undefined;
  commit: (next: tm.TimeRange) => void;
}) {
  const localX = (e: PointerEvent) => e.clientX - ctx.svg()!.getBoundingClientRect().left;
  const localY = (e: PointerEvent) => e.clientY - ctx.svg()!.getBoundingClientRect().top;

  function onPlotDown(e: PointerEvent): void {
    if (e.button !== 0 || !(e.currentTarget instanceof Element)) {
      return;
    }
    const sc = ctx.scale();
    const [startX, lane, shift, anchor] = [localX(e), ctx.laneAt(localY(e)), e.shiftKey, tm.tsOf(sc, localX(e))];
    let moved = false;
    trackDrag(
      e.currentTarget,
      e,
      (move) => {
        if (!(move instanceof PointerEvent) || (!moved && Math.abs(localX(move) - startX) < 3)) {
          return;
        }
        moved = true;
        const curScale = ctx.scale();
        ctx.commit(tm.normalizeRange(anchor, tm.tsOf(curScale, localX(move)), curScale.start, curScale.end));
      },
      () => {
        if (moved) {
          return;
        }
        const [id, selId] = [
          lane ? nearestRequestBar(lane, ctx.scale(), startX) : undefined,
          ctx.state.selectedEventId()
        ];
        if (id && shift && lane?.bars.some((b) => b.id === selId) && selId !== id) {
          ctx.state.compareWith(id);
        } else if (id) {
          ctx.state.reveal(id);
        } else if (!tm.inRange(anchor, ctx.range())) {
          ctx.state.setRange(undefined);
        }
      }
    );
  }

  function onHandleDown(edge: BrushEdge, e: PointerEvent): void {
    if (e.button !== 0 || !(e.currentTarget instanceof SVGRectElement)) {
      return;
    }
    e.stopPropagation();
    e.currentTarget.focus();
    trackDrag(
      e.currentTarget,
      e,
      (move) => {
        if (!(move instanceof PointerEvent)) {
          return;
        }
        const [at, cur] = [tm.tsOf(ctx.scale(), localX(move)), ctx.edges()];
        ctx.commit(
          edge === "from" ? { from: Math.min(at, cur.to), to: cur.to } : { from: cur.from, to: Math.max(at, cur.from) }
        );
      },
      () => {}
    );
  }

  function onHandleKey(edge: BrushEdge, e: KeyboardEvent): void {
    const next = nextHandleRange(edge, ctx.edges(), ctx.scale(), e);
    if (e.key === "Escape") {
      ctx.state.setRange(undefined);
    } else if (!next) {
      return;
    }
    e.preventDefault();
    if (next) {
      ctx.commit(next);
    }
  }

  return { onPlotDown, onHandleDown, onHandleKey };
}

export function Timeline(props: { state: WorkspaceState; compareId?: string }) {
  const s = props.state;
  const [host, svg] = [elRef<HTMLDivElement>(), elRef<SVGSVGElement>()];
  const [panel, setPanel] = createSignal<"timeline" | "bottlenecks">("timeline");
  const open = () => panel() === "bottlenecks";
  const [width, setWidth] = createSignal(1440);
  const [fontSource, setFontSource] = createSignal<HTMLElement>();
  onMount(() => {
    setFontSource(host.el);
    const obs = new ResizeObserver((entries) => setWidth(Math.max(480, Math.round(entries[0]!.contentRect.width))));
    if (host.el) {
      obs.observe(host.el);
    }
    onCleanup(() => obs.disconnect());
  });

  const data = () => s.timeline();
  const measureLabel = (text: string) => tm.measureText(text, labelFont(fontSource()));
  const subs = createMemo(() => data().subs.slice(0, L.maxSubLanes));
  const plotStart = createMemo(() => {
    const widest = Math.max(
      measureLabel(t("timeline.mainAgent")),
      ...subs().map((d) => measureLabel(d.lane.title ?? d.lane.id))
    );
    return Math.min(L.maxX0, Math.max(L.x0, L.labelX + widest + 16));
  });
  const scale = createMemo(() => tm.makeScale(data().start, data().end, plotStart(), width() - L.right));
  const extra = () => data().subs.length - subs().length;
  const bottom = createMemo(() => tm.axisTop(subs().length, extra() > 0));
  const axis = () => bottom() + (s.search.pattern() ? 18 : 0);
  const height = () => axis() + 22;
  const range = () => (tm.isFullRange(s.range(), scale()) ? undefined : s.range());
  const edges = () => range() ?? { from: scale().start, to: scale().end };
  const compactions = createMemo(() =>
    [data().main, ...data().subs].flatMap((d) => d.compactions).toSorted((a, b) => a.ts - b.ts)
  );
  const commit = (next: tm.TimeRange) => s.setRange(tm.isFullRange(next, scale()) ? undefined : next);
  const elapsed = (ts: number) => ts - scale().start;
  const laneAt = (y: number) =>
    subs().length === 0 || y < L.firstLane - L.laneStep / 2
      ? data().main
      : subs()[Math.round((y - L.firstLane) / L.laneStep)];
  const { onPlotDown, onHandleDown, onHandleKey } = createTimelineInteraction({
    state: s,
    svg: () => svg.el,
    scale,
    range,
    edges,
    laneAt,
    commit
  });

  const rangeText = () => {
    const [count, r] = [num(s.eventCount()), range()];
    return r
      ? t("timeline.rangeSelected", { from: dur(elapsed(r.from)), to: dur(elapsed(r.to)), count })
      : t("timeline.rangeAll", { duration: dur(scale().end - scale().start), count });
  };
  const onEsc = (e: KeyboardEvent) => {
    if (open() && e.key === "Escape" && !e.defaultPrevented && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      setPanel("timeline");
      if (e.currentTarget instanceof HTMLElement) {
        e.currentTarget.querySelector<HTMLButtonElement>('[aria-controls="bottlenecks"]')?.focus();
      }
    }
  };
  const brushRect = () => {
    const r = range();
    return r && { x: tm.xOf(scale(), r.from), w: Math.max(0, tm.xOf(scale(), r.to) - tm.xOf(scale(), r.from)) };
  };
  const fit = (text: string, room: number) => tm.fitMeasured(text, room, measureLabel);
  const moreY = () => L.firstLane + L.laneStep * subs().length + 4;
  const toggleBn = () => setPanel((p) => (p === "timeline" ? "bottlenecks" : "timeline"));

  return (
    <section
      class="@container flex shrink-0 flex-col border-b border-border bg-background"
      classList={{ "max-h-[48%]": open() }}
      aria-label={t("timeline.title")}
      on:keydown={onEsc}
    >
      <TimelineHeader
        rangeText={rangeText()}
        hasRange={range() !== undefined}
        open={open()}
        onClearRange={() => s.setRange(undefined)}
        onToggleBottlenecks={toggleBn}
      />
      <Show when={open()}>
        <Bottlenecks state={s} />
      </Show>
      <div hidden={open()} ref={host.set} class="w-full">
        <svg
          ref={svg.set}
          width={width()}
          height={height()}
          viewBox={`0 0 ${width()} ${height()}`}
          class="block select-none"
          role="group"
          aria-label={t("timeline.label")}
        >
          {brushRect() && (
            <rect
              x={brushRect()!.x}
              y="10"
              width={brushRect()!.w}
              height={bottom() - 12}
              fill="var(--kind-request)"
              fill-opacity="0.07"
            />
          )}
          <MainLane
            draw={data().main}
            scale={scale()}
            top={data().top}
            sel={s.selectedEventId()}
            cmp={props.compareId}
          />
          <For each={subs()}>
            {(draw, i) => (
              <SubLane
                draw={draw}
                index={i()}
                scale={scale()}
                sel={s.selectedEventId()}
                cmp={props.compareId}
                fit={fit}
              />
            )}
          </For>
          {extra() > 0 && (
            <text x={L.labelX} y={moreY()} class="font-sans" font-size="12" fill="var(--subtle-foreground)">
              {t("timeline.moreLanes", { count: extra() })}
            </text>
          )}
          <Show when={s.search.pattern()}>
            <SearchMarks search={s.search} scale={scale()} top={bottom()} />
          </Show>
          <TimelineAxis scale={scale()} top={axis()} />
          <rect
            x={scale().x0}
            y="0"
            width={scale().x1 - scale().x0}
            height={bottom()}
            fill="transparent"
            class="cursor-crosshair"
            data-testid="timeline-plot"
            onPointerDown={onPlotDown}
          />
          <CompactionLayer marks={compactions()} scale={scale()} bottom={bottom() - 2} right={width() - 4} />
          <For each={["from", "to"] as const}>
            {(edge) => (
              <BrushHandle
                edge={edge}
                scale={scale()}
                edges={edges()}
                active={range() !== undefined}
                bottom={bottom()}
                onDown={onHandleDown}
                onKey={onHandleKey}
              />
            )}
          </For>
        </svg>
      </div>
    </section>
  );
}
