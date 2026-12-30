import type { AgentListEntry, SessionContentHit, SessionListRow } from "@rivus/estela-core";
import type { JSX } from "solid-js";
import { createMemo, For } from "solid-js";
import { AgentMark } from "@/components/agent-mark.tsx";
import { dash, dur, num, numOpt } from "@/i18n/locale-format.ts";
import { locale, translate as t } from "@/i18n/locale.ts";
import * as fmt from "@/lib/format.ts";
import { RowBadges } from "./row-badges.tsx";
import { RowSummary } from "./row-summary.tsx";

const HEAD = [
  ["hidden w-[60px] md:inline", "browser.turns"],
  ["hidden w-[56px] sm:inline md:w-[70px]", "browser.requests"],
  ["w-[54px] sm:w-[76px]", "browser.tokens"],
  ["hidden w-[70px] md:inline", "browser.duration"],
  ["w-[56px] sm:w-[70px]", "browser.active"]
] as const;
const optId = (id: string) => `session-${id}`;
const isNarrowViewport = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(max-width: 1279.98px)").matches;
const S = {
  head: "flex h-[34px] shrink-0 items-center gap-2.5 border-b border-border px-3 text-[11.5px] whitespace-nowrap text-subtle sm:gap-3.5 sm:px-[18px]",
  list: "min-h-0 flex-1 overflow-y-auto outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
  row: "session-row flex h-[52px] items-center gap-2.5 border-b border-border px-3 sm:gap-3.5 sm:px-[18px]",
  sel: "bg-selection shadow-[inset_0_0_0_1px_var(--selection-ring)]",
  cell: "shrink-0 text-right font-mono text-[12px] text-muted-foreground"
} as const;

function errorTitle(row: SessionListRow): string | undefined {
  if (row.state !== "failed") {
    return undefined;
  }
  const where = row.error.file ? `${row.error.file}${row.error.line !== undefined ? `:${row.error.line}` : ""}` : "";
  return [where, row.error.reason].filter(Boolean).join("\n");
}

export function SessionList(props: {
  agents: AgentListEntry[];
  rows: SessionListRow[];
  hits: ReadonlyMap<string, SessionContentHit>;
  now: number;
  selected?: string;
  empty: string;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onKeyDown: JSX.EventHandler<HTMLDivElement, KeyboardEvent>;
  ref?: (el: HTMLDivElement) => void;
}) {
  const names = createMemo(() => new Map(props.agents.map((a) => [a.id, a.displayName])));
  const grouped = createMemo(() => {
    const keys: string[] = [];
    const byKey = new Map<string, { bucket: fmt.DayBucket; rows: SessionListRow[] }>();
    for (const row of props.rows) {
      const bucket = fmt.dayBucket(row.lastActiveAt, props.now);
      const key = fmt.bucketKey(bucket);
      let g = byKey.get(key);
      if (!g) {
        keys.push(key);
        byKey.set(key, (g = { bucket, rows: [] }));
      }
      g.rows.push(row);
    }
    return { keys, byKey };
  });
  const dayKeys = createMemo(() => grouped().keys, undefined, {
    equals: (a, b) => a.length === b.length && a.every((k, i) => k === b[i])
  });
  const heading = (b: fmt.DayBucket) =>
    b.kind === "day"
      ? fmt.formatDayHeading(b.day, locale(), props.now)
      : b.kind === "today"
        ? fmt.relativeDay(0, locale())
        : b.kind === "yesterday"
          ? fmt.relativeDay(-1, locale())
          : t("browser.earlierThisWeek");

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class={S.head} aria-hidden="true">
        <span class="w-[22px] shrink-0" />
        <span class="min-w-0 flex-1 whitespace-nowrap">{t("browser.session")}</span>
        <span class="hidden w-16 shrink-0 sm:inline" />
        <For each={HEAD}>
          {([cls, k]) => <span class={`${cls} shrink-0 text-right whitespace-nowrap`}>{t(k)}</span>}
        </For>
      </div>
      <div
        ref={props.ref}
        class={S.list}
        role="listbox"
        tabIndex={0}
        aria-label={t("browser.title")}
        aria-activedescendant={props.selected ? optId(props.selected) : undefined}
        onKeyDown={props.onKeyDown}
      >
        {props.rows.length === 0 ? (
          <p class="px-[18px] py-8 text-[13px] text-muted-foreground">{props.empty}</p>
        ) : (
          <For each={dayKeys()}>
            {(key) => {
              const group = () => grouped().byKey.get(key);
              const label = () => {
                const g = group();
                return g ? heading(g.bucket) : "";
              };
              return (
                <div role="group" aria-label={label()}>
                  <div class="flex h-[34px] items-center gap-2.5 px-[18px]" aria-hidden="true">
                    <span class="section-label text-muted-foreground">{label()}</span>
                    <span class="font-mono text-[11.5px] text-subtle">{num(group()?.rows.length ?? 0)}</span>
                  </div>
                  <For each={group()?.rows ?? []}>
                    {(row) => {
                      const ready = row.state === "ready" ? row : undefined;
                      const active = () =>
                        row.lastActiveAt ? fmt.formatActive(row.lastActiveAt, locale(), props.now) : dash();
                      return (
                        <div
                          id={optId(row.traceId)}
                          role="option"
                          aria-selected={props.selected === row.traceId}
                          data-trace-id={row.traceId}
                          data-agent={row.agent}
                          title={errorTitle(row)}
                          class={`${S.row} ${row.state === "failed" ? "cursor-default" : "cursor-pointer xl:cursor-default"} ${props.selected === row.traceId ? S.sel : "hover:bg-accent"}`}
                          onClick={() => {
                            props.onSelect(row.traceId);
                            if (row.state !== "failed" && isNarrowViewport()) {
                              props.onOpen(row.traceId);
                            }
                          }}
                          onDblClick={() => props.onOpen(row.traceId)}
                        >
                          <AgentMark id={row.agent} />
                          <RowSummary
                            row={row}
                            agentName={names().get(row.agent) ?? row.agent}
                            hit={props.hits.get(row.traceId)}
                          />
                          <RowBadges ready={ready} />
                          <span class={`hidden w-[60px] md:inline ${S.cell}`}>{numOpt(ready?.turns)}</span>
                          <span class={`hidden w-[56px] sm:inline md:w-[70px] ${S.cell}`}>
                            {numOpt(ready?.requests)}
                          </span>
                          <span class={`w-[54px] sm:w-[76px] ${S.cell}`}>
                            {fmt.formatOptional(ready?.inputTokens, fmt.formatTokens, dash())}
                          </span>
                          <span class={`hidden w-[70px] md:inline ${S.cell}`}>
                            {fmt.formatOptional(ready?.durationMs, (v) => dur(v), dash())}
                          </span>
                          <span class="w-[56px] shrink-0 text-right text-[12px] whitespace-nowrap text-subtle sm:w-[70px] sm:text-[12.5px]">
                            {active()}
                          </span>
                        </div>
                      );
                    }}
                  </For>
                </div>
              );
            }}
          </For>
        )}
      </div>
    </div>
  );
}
