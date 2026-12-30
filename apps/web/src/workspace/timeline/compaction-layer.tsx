import { createMemo, createSignal, For, onMount } from "solid-js";
import { dur } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { formatTokens } from "@/lib/format.ts";
import * as tm from "../model/timeline-model.ts";

const monoFont = (el?: Element) =>
  typeof document === "undefined"
    ? "10.5px monospace"
    : `10.5px ${getComputedStyle(el?.isConnected ? el : document.body).fontFamily}`;
const BOX_TXT = {
  y: "17",
  class: "font-mono",
  "font-size": "10.5",
  fill: "var(--foreground)",
  style: { "white-space": "pre" }
} as const;

const boxEl = (box: tm.LabelBox, label: string, more = 0, raised = false) => (
  <g pointer-events="none" data-testid="compaction-box">
    <rect
      x={box.x}
      y="4"
      width={box.width}
      height="18"
      rx="4"
      fill="var(--muted)"
      stroke={raised ? "var(--foreground)" : "var(--input)"}
    />
    <text x={box.x + tm.COMPACTION_PAD} {...BOX_TXT}>
      {label}
      {more > 0 && <tspan fill="var(--subtle-foreground)">{tm.moreCompactionsText(more)}</tspan>}
    </text>
  </g>
);

export function CompactionLayer(p: {
  marks: tm.CompactionMark[];
  scale: tm.TimeScale;
  bottom: number;
  right: number;
  timed?: boolean;
}) {
  const [groupEl, setGroupEl] = createSignal<SVGGElement>();
  let refEl: SVGGElement | undefined;
  onMount(() => setGroupEl(refEl));
  const labelFont = createMemo(() => monoFont(groupEl()));
  const items = createMemo(() =>
    p.marks.map((mark) => {
      const nums =
        mark.preTokens !== undefined && mark.postTokens !== undefined
          ? `  ${formatTokens(mark.preTokens)} → ${formatTokens(mark.postTokens)}`
          : "";
      const label = `${t("timeline.compacted")}${nums}`;
      return {
        mark,
        label,
        x: tm.xOf(p.scale, mark.ts),
        width: tm.measureText(label, labelFont(), 6.3) + tm.COMPACTION_PAD * 2
      };
    })
  );
  const slots = createMemo(() => {
    const base = items();
    let layout = tm.layoutLabels(base, p.right);
    for (let pass = 0; pass < 3; pass++) {
      const next = tm.layoutLabels(
        base.map((item, i) => {
          const prev = layout[i]!;
          const extra =
            prev.kind === "boxed" && prev.more > 0
              ? tm.measureText(tm.moreCompactionsText(prev.more), labelFont(), 6.3)
              : 0;
          return { x: item.x, width: item.width + extra };
        }),
        p.right
      );
      const same = next.every((s, i) => {
        const prev = layout[i]!;
        return s.kind === prev.kind && (s.kind !== "boxed" || (prev.kind === "boxed" && s.more === prev.more));
      });
      layout = next;
      if (same) {
        break;
      }
    }
    return layout;
  });
  const [active, setActive] = createSignal<number>();
  const [focusIdx, setFocusIdx] = createSignal(0);
  const targets: SVGRectElement[] = [];
  const spoken = (item: { label: string; mark: tm.CompactionMark }) =>
    p.timed === false
      ? item.label
      : t("timeline.compactionAt", { label: item.label, time: dur(item.mark.ts - p.scale.start) });
  const raised = () => {
    const i = active();
    const [item, slot] = i === undefined ? [undefined, undefined] : [items()[i], slots()[i]];
    return (
      item && boxEl(slot?.kind === "boxed" ? slot.box : tm.placeLabel(item.x, item.width, p.right), item.label, 0, true)
    );
  };
  const RULE = {
    y1: "8",
    stroke: "var(--foreground)",
    "stroke-width": "1.2",
    "stroke-dasharray": "4 3",
    "pointer-events": "none"
  } as const;
  return (
    <g ref={(el) => (refEl = el)} class="font-mono">
      <For each={items()}>{(x) => <line x1={x.x} x2={x.x} y2={p.bottom} {...RULE} />}</For>
      <For each={items()}>
        {(item, i) => (
          <>
            {(() => {
              const s = slots()[i()];
              return s?.kind === "boxed" && boxEl(s.box, item.label, s.more);
            })()}
          </>
        )}
      </For>
      <g role="group" aria-label={t("timeline.compactionsLabel")}>
        <For each={items()}>
          {(item, i) => (
            <rect
              ref={(el) => (targets[i()] = el)}
              {...tm.ruleTarget(item.x)}
              fill="transparent"
              class="cursor-default outline-none focus-visible:stroke-foreground"
              tabindex={i() === Math.min(focusIdx(), items().length - 1) ? 0 : -1}
              role="img"
              aria-label={spoken(item)}
              data-marker="compaction"
              data-label={item.label}
              data-boxed={slots()[i()]?.kind === "boxed" ? "true" : "false"}
              onPointerEnter={() => setActive(i())}
              onPointerLeave={() => setActive(undefined)}
              onFocus={() => (setActive(i()), setFocusIdx(i()))}
              onBlur={() => setActive(undefined)}
              onKeyDown={(e) => {
                const next = tm.rovingIndex(i(), e.key, items().length);
                if (next !== undefined) {
                  e.preventDefault();
                  setFocusIdx(next);
                  targets[next]?.focus();
                }
              }}
            >
              <title>{spoken(item)}</title>
            </rect>
          )}
        </For>
      </g>
      {raised()}
    </g>
  );
}
