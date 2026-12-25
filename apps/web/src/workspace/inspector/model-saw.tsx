import type { Capability } from "@rivus/agent-kit/transcript";
import { reconstruct, slotEventIds, type ContextSlot, type ContextSlotName } from "@rivus/estela-kernel";
import { createMemo, For } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { countText } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { rowText } from "@/lib/event-text.ts";
import { cx, formatTokens } from "@/lib/format.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";
import { EventIdList } from "./event-id-list.tsx";
import { slotClass, SlotSwatch } from "./slot-swatch.tsx";

const SLOT_CAP: Partial<Record<ContextSlotName, Capability>> = { system: "systemPrompt", tools: "toolSchemas" };
const covers = (names: ContextSlotName[]) =>
  names.length === 5
    ? t("inspector.allSlots")
    : names.map((n) => t(`inspector.slots.${n}`)).join(t("inspector.listSeparator"));
const recordedBy = (s: ContextSlot) =>
  (s.name === "system" || s.name === "tools") && s.status !== "unavailable" ? s.recordedBy : undefined;
const S = {
  badge: "rounded-full border border-input px-[9px] py-px text-[12px] whitespace-nowrap text-muted-foreground",
  summary:
    "m-0 rounded-md border border-border bg-background p-2.5 text-[12.5px] leading-normal text-muted-foreground [unicode-bidi:isolate]",
  link: "flex items-center gap-1.5 self-start text-[12.5px] text-link hover:underline"
} as const;

function unavailableNote(capabilities: readonly Capability[], slots: readonly ContextSlot[]): string | undefined {
  const unavail = slots.filter((s) => s.status === "unavailable");
  const elsewhere = (s: ContextSlot) => {
    const cap = SLOT_CAP[s.name];
    return cap !== undefined && capabilities.includes(cap);
  };
  const list = (items: readonly ContextSlot[]) => {
    const p = items.map((s) => t(`inspector.slotPhrases.${s.name}`));
    return p.length > 1
      ? `${p.slice(0, -1).join(t("inspector.listSeparator"))}${t("inspector.listJoin")}${p.at(-1)}`
      : p[0]!;
  };
  const [never, later] = [unavail.filter((s) => !elsewhere(s)), unavail.filter(elsewhere)];
  const lines = [
    never.length ? t("inspector.unavailableNote", { slots: list(never) }) : "",
    later.length ? t("inspector.unavailableHereNote", { slots: list(later) }) : ""
  ].filter(Boolean);
  return lines.length ? lines.join(" ") : undefined;
}

export function ModelSaw(props: { state: WorkspaceState; eventId: string }) {
  const trace = () => props.state.session().trace;
  const model = () => props.state.model();
  const result = createMemo(() => reconstruct(trace(), props.eventId));
  const avail = () => {
    const r = result();
    return r.completeness === "unavailable" ? undefined : r;
  };
  const slots = () => avail()?.slots ?? [];
  const tokens = () => avail()?.tokens ?? [];
  const headline = () => tokens().find((g) => g.from === "request.inputTokens") ?? tokens()[0];
  const earlier = () => {
    const f = model().requests.get(props.eventId);
    return f && f.index > 0 ? f.lane.requests[f.index - 1]!.inputTokens : undefined;
  };
  const completeness = () => {
    if (result().completeness === "unavailable") {
      return t("inspector.notReconstructable");
    }
    const n = slots().filter((s) => s.status === "unavailable").length;
    return n === 0
      ? t("inspector.complete")
      : n === 1
        ? t("inspector.partialOne")
        : t("inspector.partialMany", { count: n });
  };
  const note = () => unavailableNote(trace().capabilities, slots());
  const summaryText = createMemo(() => {
    const s = slots().find((slot) => slot.name === "summary");
    return s
      ? slotEventIds(s)
          .map((id) => model().byId.get(id))
          .map((e) => (e ? (rowText(e).text ?? "") : ""))
          .filter(Boolean)
          .join(" ")
      : "";
  });

  return (
    <div class="flex flex-col gap-[18px]" data-testid="model-saw">
      <div class="flex flex-col gap-3">
        <div class="flex items-baseline justify-between gap-3">
          <h3 class="section-label m-0 text-muted-foreground">
            {t(
              model().byId.get(props.eventId)?.kind === "request"
                ? "inspector.contextAtRequest"
                : "inspector.contextAtEvent"
            )}
          </h3>
          <span class={S.badge}>{completeness()}</span>
        </div>
        {headline() ? (
          <div class="font-mono text-[26px] font-medium tracking-[-0.02em]">
            {formatTokens(headline()!.tokens)}{" "}
            <span class="text-[13px] font-normal tracking-normal text-subtle">
              {t("inspector.tokens")}
              {earlier() ? ` · ${t("inspector.wasEarlier", { value: formatTokens(earlier()!) })}` : ""}
            </span>
          </div>
        ) : (
          <p class="m-0 text-[13px] text-subtle">{t("inspector.noTokens")}</p>
        )}
        <div class="flex gap-0.5" aria-hidden="true">
          <For each={slots()}>
            {(slot) => <div class={cx("box-border h-3 flex-1 rounded-[3px]", slotClass(slot))} />}
          </For>
        </div>
        <ul class="m-0 flex list-none flex-col p-0">
          <For each={slots()}>
            {(slot) => {
              const [count, srcId] = [slotEventIds(slot).length, recordedBy(slot)];
              const ord = () => (srcId ? model().ordinals.get(srcId) : undefined);
              return (
                <li
                  class="flex h-[27px] items-center justify-between border-b border-border"
                  data-slot={slot.name}
                  data-status={slot.status}
                >
                  <span class="flex items-center gap-[9px] text-[13px] text-foreground">
                    <SlotSwatch slot={slot} />
                    {t(`inspector.slots.${slot.name}`)}
                  </span>
                  <span class="flex items-baseline gap-2.5">
                    {srcId && (
                      <Btn
                        class="text-[12px] text-link hover:underline"
                        data-testid="slot-source"
                        onClick={() => props.state.reveal(srcId)}
                      >
                        {ord() ? t("inspector.slotRecordedAt", { ordinal: ord()! }) : t("inspector.slotRecorded")}
                      </Btn>
                    )}
                    <span
                      class={cx(
                        "font-mono text-[12px]",
                        slot.status === "present" ? "text-muted-foreground" : "text-subtle"
                      )}
                    >
                      {slot.status === "unavailable"
                        ? t("inspector.slotUnavailable")
                        : slot.status === "empty"
                          ? t("inspector.slotEmpty")
                          : count > 0
                            ? countText(count, "inspector.slotEventsOne", "inspector.slotEvents")
                            : ""}
                    </span>
                  </span>
                </li>
              );
            }}
          </For>
        </ul>
        {tokens().length > 0 && (
          <div class="flex flex-col gap-1.5" data-testid="recorded-counts">
            <span class="text-[12px] text-subtle">{t("inspector.recordedCounts")}</span>
            <For each={tokens()}>
              {(g) => (
                <div
                  class="flex items-baseline gap-2.5 text-[12.5px]"
                  data-from={g.from}
                  data-tokens={g.tokens}
                  data-slots={g.slots.join(" ")}
                >
                  <span class="w-[52px] shrink-0 font-mono text-foreground">{formatTokens(g.tokens)}</span>
                  <span class="text-muted-foreground">
                    {t(g.from === "request.inputTokens" ? "inspector.fromInput" : "inspector.fromPost")} ·{" "}
                    {covers(g.slots)}
                  </span>
                </div>
              )}
            </For>
          </div>
        )}
        {note() && <p class="m-0 text-[12px] leading-normal text-subtle">{note()}</p>}
        {model().requests.has(props.eventId) && (
          <Btn class={S.link} data-testid="open-compare" onClick={() => props.state.setTab("compare")}>
            {t("compare.open")}
            <Icon name="arrowRight" size={13} />
          </Btn>
        )}
      </div>
      <EventIdList
        title={t("inspector.dropped")}
        ids={avail()?.removedIds ?? []}
        empty={t("inspector.noneDropped")}
        preview={3}
        struck
        listTestId="dropped"
        countTestId="dropped-count"
        showAllLabel={(c) => t("inspector.showAll", { count: c })}
        hasExtra={Boolean(summaryText())}
        extraExpanded={() =>
          summaryText() && (
            <p class={S.summary} dir="auto">
              {summaryText()}
            </p>
          )
        }
        model={model()}
        onSelectEvent={props.state.reveal}
      />
    </div>
  );
}
