import { mainAgentId, type CostTotal, type TraceCost, type TraceEvent } from "@rivus/estela-kernel";
import type { JSX } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { HighlightedText } from "@/components/highlighted-text.tsx";
import { Icon } from "@/components/icon.tsx";
import { KindMark } from "@/components/kind-mark.tsx";
import { countText, dash, dur, num, tps } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { costBasisText, costShort } from "@/lib/cost-text.ts";
import {
  escapeBidi,
  exitCode,
  isShortened,
  previewText,
  rowText,
  toolTarget,
  unwrapDisplayPrompt
} from "@/lib/event-text.ts";
import * as fmt from "@/lib/format.ts";
import { isFailedResult, type LedgerModel, type RowKind } from "../model/ledger-model.ts";
import type { VirtualRow } from "../model/ledger-view.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";

export interface RowContext {
  model: LedgerModel;
  cost: TraceCost;
  turnCosts: ReadonlyMap<string, CostTotal>;
  start: number;
  dim: boolean;
  turnNumber: (index: number, hasPrompt: boolean) => number | undefined;
}

const S = {
  hdr: "flex h-full items-center gap-2 border-b border-border bg-secondary pr-3 pl-3 @[560px]:gap-2.5 @[560px]:pr-4 @[560px]:pl-[18px]",
  chev: "grid size-6 -ml-1 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground",
  frame: "flex h-full items-center gap-2.5 border-b border-border pr-3 @[560px]:gap-3.5 @[560px]:pr-4",
  body: "min-w-0 flex-1 truncate text-[13px] text-foreground [unicode-bidi:isolate]",
  metric: "hidden w-[164px] shrink-0 truncate text-right font-mono text-[11.5px] text-muted-foreground @[560px]:block",
  time: "w-[46px] shrink-0 text-right font-mono text-[11.5px] text-subtle @[560px]:w-[52px]",
  badge:
    "hidden shrink-0 items-center gap-1.5 rounded-full border border-input px-[9px] py-0.5 text-[11.5px] text-muted-foreground @[560px]:flex",
  short:
    "inline-flex shrink-0 rounded border border-input px-1.5 align-[1px] text-[10.5px] leading-[15px] text-muted-foreground",
  lane: "min-w-0 flex-1 truncate text-[13px] font-semibold whitespace-nowrap text-foreground [unicode-bidi:isolate]",
  compact:
    "compaction-stripes flex h-full items-center gap-2.5 border-b border-border pr-3 pl-3 @[560px]:gap-3 @[560px]:pr-4 @[560px]:pl-5",
  hooks: "flex h-full items-center gap-2.5 border-b border-border pr-3 text-subtle @[560px]:pr-4"
} as const;

const chev = (collapsed: boolean, label: string, onToggle: () => void) => (
  <Btn
    tabindex="-1"
    class={S.chev}
    aria-expanded={!collapsed}
    aria-label={t(collapsed ? "ledger.expandRow" : "ledger.collapseRow", { label })}
    onClick={(e) => (e.stopPropagation(), onToggle())}
  >
    <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={15} />
  </Btn>
);

const frame = (
  ordinal: number | undefined,
  kind: RowKind,
  depth: 0 | 1,
  dimmed: boolean,
  lane: boolean | undefined,
  body: JSX.Element,
  time: string,
  metric = "",
  marker?: JSX.Element,
  status?: JSX.Element
) => (
  <div class={fmt.cx(S.frame, depth === 1 ? "pl-8 @[560px]:pl-11" : "pl-3 @[560px]:pl-5", dimmed && "opacity-45")}>
    {depth === 1 && (
      <span
        class={fmt.cx("-ml-6 h-full w-0.5 shrink-0", lane ? "bg-kind-subagent/60" : "bg-input")}
        aria-hidden="true"
      />
    )}
    <span class="w-[30px] shrink-0 font-mono text-[11px] text-subtle">{ordinal || ""}</span>
    <KindMark kind={kind} />
    <div class={S.body} dir="auto">
      {body}
    </div>
    {marker}
    {status}
    <span class={S.metric}>{metric}</span>
    <span class={S.time} data-testid="row-time">
      {time}
    </span>
  </div>
);

/** A group header's figures on the right; `title` carries the basis notes a pointer can read. */
const totals = (testId: string, title: string | undefined, text: string) => (
  <span
    class="hidden shrink-0 font-mono text-[11.5px] text-subtle @[480px]:inline"
    title={title || undefined}
    data-testid={testId}
  >
    {text}
  </span>
);

type TurnRow = Extract<VirtualRow, { type: "turn" }>;
type LaneRow = Extract<VirtualRow, { type: "lane" }>;
type EntryRow = Extract<VirtualRow, { type: "entry" }>;

function renderTurnRow(r: TurnRow, ctx: RowContext, st: WorkspaceState): JSX.Element {
  const g = r.group;
  const turnNo = ctx.turnNumber(g.turn.index, g.turn.promptEventId !== undefined);
  const pe = g.turn.promptEventId ? ctx.model.byId.get(g.turn.promptEventId) : undefined;
  const turnLabel = turnNo === undefined ? t("ledger.beforePrompt") : t("ledger.turn", { index: turnNo });
  const prompt =
    pe?.kind === "user" && pe.payload.text?.trim() ? `“${previewText(unwrapDisplayPrompt(pe.payload.text))}”` : "";
  const cost = ctx.turnCosts.get(g.id);
  const tr = g.turn.totals;
  const sum = [
    countText(tr.requests, "ledger.requestCountOne", "ledger.requestCount"),
    tr.durationMs !== undefined ? dur(tr.durationMs) : "",
    tr.tokensPerSecond !== undefined ? tps(tr.tokensPerSecond) : "",
    cost ? costShort(cost) : ""
  ]
    .filter(Boolean)
    .join(" · ");
  const title = [
    cost?.requests ? costBasisText(ctx.cost.version) : "",
    tr.tokensPerSecond !== undefined ? t("speed.basis") : ""
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div class={S.hdr}>
      {chev(r.collapsed, turnLabel, () => st.toggleTurn(g.id))}
      <span class="min-w-[52px] shrink-0 text-[12.5px] font-semibold whitespace-nowrap text-foreground">
        {turnLabel}
      </span>
      <span class="min-w-0 flex-1 truncate text-[13px] text-muted-foreground [unicode-bidi:isolate]" dir="auto">
        {prompt}
      </span>
      {g.hidden > 0 && (
        <span class={S.badge}>
          <Icon name="eye" size={12} class="text-subtle" />
          {t("ledger.hiddenBadge")}
        </span>
      )}
      {totals("turn-totals", title, sum)}
    </div>
  );
}

function renderLaneRow(r: LaneRow, ctx: RowContext, st: WorkspaceState): JSX.Element {
  const cost = ctx.cost.lanes.get(r.laneId);
  const title =
    r.title === undefined && r.laneId === mainAgentId(ctx.model.trace)
      ? t("timeline.mainAgent")
      : r.unavailable
        ? t("timeline.laneUnavailable", { title: escapeBidi(r.title ?? r.laneId) })
        : escapeBidi(r.title ?? r.laneId);
  const sum = [countText(r.requests, "ledger.requestCountOne", "ledger.requestCount"), cost ? costShort(cost) : ""]
    .filter(Boolean)
    .join(" · ");
  return (
    <div class={S.hdr}>
      {chev(r.collapsed, title, () => st.toggleLane(r.laneId))}
      <span class={S.lane} dir="auto" title={r.unavailable ? t("timeline.laneUnavailableNote") : undefined}>
        {title}
      </span>
      {totals("lane-totals", cost ? costBasisText(ctx.cost.version) : undefined, sum)}
    </div>
  );
}

function eventMetric(ev: TraceEvent, ctx: RowContext): string {
  const req = ctx.model.requests.get(ev.id)?.entry;
  if (req) {
    return req.inputTokens === undefined && req.outputTokens === undefined
      ? dash()
      : t("ledger.inOut", {
          input: req.inputTokens === undefined ? dash() : fmt.formatTokens(req.inputTokens),
          output: req.outputTokens === undefined ? dash() : fmt.formatTokens(req.outputTokens)
        });
  }
  return ev.kind === "system" && ev.payload.durationMs !== undefined ? dur(ev.payload.durationMs) : "";
}

function toolStatus(res: TraceEvent | undefined, code: number | undefined): JSX.Element | undefined {
  if (isFailedResult(res)) {
    return (
      <span class="flex shrink-0 items-center gap-[5px] text-[12px] text-destructive" data-testid="failed-tool">
        <Icon name="warning" size={13} />
        <span class="font-mono">{code !== undefined ? t("ledger.exit", { code }) : t("ledger.failed")}</span>
      </span>
    );
  }
  if (code === 0) {
    return (
      <span class="flex shrink-0 items-center gap-[5px] text-[12px] text-muted-foreground">
        <Icon name="check" size={13} class="text-kind-user" />
        <span class="font-mono">{t("ledger.exit", { code: 0 })}</span>
      </span>
    );
  }
  return undefined;
}

function renderEventEntry(
  r: EntryRow,
  e: Extract<EntryRow["entry"], { type: "event" }>,
  ctx: RowContext,
  st: WorkspaceState
): JSX.Element {
  const ev = ctx.model.byId.get(e.eventId)!;
  const res = e.resultId ? ctx.model.byId.get(e.resultId) : undefined;
  const baseTxt = rowText(ev);
  const txt =
    ev.kind === "user" && ev.payload.text
      ? { ...baseTxt, text: previewText(unwrapDisplayPrompt(ev.payload.text)) }
      : baseTxt;
  const metric = eventMetric(ev, ctx);
  const dimmed =
    ctx.dim && (ctx.model.hidden.has(e.eventId) || (e.resultId !== undefined && ctx.model.hidden.has(e.resultId)));
  const pat = st.search.matchFor(e.eventId)?.pattern;
  const status = e.kind === "tool" ? toolStatus(res, exitCode(res)) : undefined;
  const marker =
    isShortened(ev) || isShortened(res) ? (
      <span class={S.short} data-testid="shortened">
        {t("ledger.shortened")}
      </span>
    ) : undefined;
  return frame(
    e.ordinal,
    e.kind,
    r.depth,
    dimmed,
    r.lane,
    <>
      {txt.text && (
        <span class={txt.muted ? "text-reasoning-text" : undefined}>
          <HighlightedText text={txt.text} pattern={pat} />
        </span>
      )}
      {txt.mono && (
        <span class="ml-1.5 font-mono text-[12px]">
          <HighlightedText text={txt.mono} pattern={pat} />
        </span>
      )}
    </>,
    fmt.elapsedFrom(ev.ts, ctx.start),
    metric,
    marker,
    status
  );
}

function renderSubagentEntry(
  r: EntryRow,
  e: Extract<EntryRow["entry"], { type: "subagent" }>,
  ctx: RowContext,
  st: WorkspaceState
): JSX.Element {
  const spawn = e.eventId ? ctx.model.byId.get(e.eventId) : undefined;
  const list = e.children.flatMap((c) => (c.type === "event" ? [ctx.model.byId.get(c.eventId)!] : []));
  const reqs = list.filter((ev) => ev.kind === "request").length;
  const span = list.length > 1 ? list.at(-1)!.ts - list[0]!.ts : 0;
  const count =
    reqs > 0
      ? countText(reqs, "ledger.requestCountOne", "ledger.requestCount")
      : countText(list.length, "ledger.eventCountOne", "ledger.eventCount");
  const target = spawn?.kind === "tool_call" ? toolTarget(spawn.payload.args) : "";
  const pat = st.search.matchFor(e.eventId)?.pattern;
  return frame(
    e.ordinal,
    "subagent",
    0,
    ctx.dim && e.eventId !== undefined && ctx.model.hidden.has(e.eventId),
    false,
    <>
      <span>
        <HighlightedText
          text={[escapeBidi(e.title ?? e.laneId), target ? `“${target}”` : ""].filter(Boolean).join(" · ")}
          pattern={pat}
        />
      </span>
      <Btn
        tabindex="-1"
        aria-expanded={r.expanded}
        class="ml-2 inline-flex min-h-6 items-center py-1 text-[12px] text-lane-link hover:underline"
        onClick={(ev) => (ev.stopPropagation(), st.toggleEntry(e.id))}
      >
        {t(r.expanded ? "ledger.closeLane" : "ledger.openLane")}
      </Btn>
    </>,
    fmt.elapsedFrom(spawn?.ts ?? list[0]?.ts, ctx.start),
    [count, span > 0 ? dur(span) : ""].filter(Boolean).join(" · ")
  );
}

function renderCompactionEntry(e: Extract<EntryRow["entry"], { type: "compaction" }>, ctx: RowContext): JSX.Element {
  const ev = ctx.model.byId.get(e.eventId)!;
  const pl = ev.kind === "compaction" ? ev.payload : undefined;
  const sh = ctx.model.shadowed.get(e.eventId);
  const leftText =
    !sh || sh.from === undefined
      ? ""
      : sh.count === 1
        ? t("ledger.leftViewOne", { from: sh.from })
        : t(sh.from === sh.to ? "ledger.leftViewSingle" : "ledger.leftView", {
            count: num(sh.count),
            from: sh.from,
            to: sh.to!
          });
  return (
    <div class={S.compact} data-testid="compaction-row">
      <span class="w-[30px] shrink-0" />
      <Icon name="compact" size={16} class="shrink-0 text-foreground" />
      <span class="shrink-0 text-[13px] font-medium text-foreground">
        {t(pl?.trigger === "auto" ? "ledger.autoCompacted" : "ledger.compacted")}
      </span>
      {pl?.preTokens !== undefined && pl.postTokens !== undefined && (
        <span class="shrink-0 font-mono text-[12px] text-muted-foreground">
          {t("ledger.compactionTokens", {
            pre: fmt.formatTokens(pl.preTokens),
            post: fmt.formatTokens(pl.postTokens)
          })}
        </span>
      )}
      <span class="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">{leftText}</span>
      <span class={S.time}>{fmt.elapsedFrom(ev.ts, ctx.start)}</span>
    </div>
  );
}

export function LedgerRowBody(props: { row: VirtualRow; ctx: RowContext; state: WorkspaceState }) {
  return (
    <>
      {(() => {
        const [r, ctx, st] = [props.row, props.ctx, props.state];
        if (r.type === "turn") {
          return renderTurnRow(r, ctx, st);
        }
        if (r.type === "lane") {
          return renderLaneRow(r, ctx, st);
        }
        const e = r.entry;
        if (e.type === "event") {
          return renderEventEntry(r, e, ctx, st);
        }
        if (e.type === "subagent") {
          return renderSubagentEntry(r, e, ctx, st);
        }
        if (e.type === "compaction") {
          return renderCompactionEntry(e, ctx);
        }
        return (
          <div class={fmt.cx(S.hooks, r.depth === 1 ? "pl-[88px]" : "pl-16")}>
            <Icon name="hooks" size={13} />
            <span class="text-[12px]">{t("ledger.hooksFolded", { count: num(e.count) })}</span>
          </div>
        );
      })()}
    </>
  );
}
