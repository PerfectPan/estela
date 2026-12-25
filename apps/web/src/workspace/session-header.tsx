import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type { Trace, TraceCost } from "@rivus/estela-kernel";
import type { JSX } from "solid-js";
import { AgentMark } from "@/components/agent-mark.tsx";
import { agentName } from "@/components/agents.ts";
import { Btn } from "@/components/btn.tsx";
import { Metric } from "@/components/metric.tsx";
import { dash, dur, numOpt, percent, startText, tps } from "@/i18n/locale-format.ts";
import { translate as t, type MessageKey } from "@/i18n/locale.ts";
import { costBasisText, costHeadline, totalCostDetail } from "@/lib/cost-text.ts";
import { escapeBidi } from "@/lib/event-text.ts";
import * as fmt from "@/lib/format.ts";

const cnt = (n: number | undefined, one: MessageKey, many: MessageKey) => t(n === 1 ? one : many);
const S = {
  hdr: "flex shrink-0 items-end justify-between gap-8 border-b border-border px-5 pt-5 pb-4",
  ehdr: "flex min-h-[38px] shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-4 py-1.5",
  cwd: "min-w-0 truncate font-mono text-[12px] [unicode-bidi:isolate]",
  h1: "m-0 truncate text-[26px] leading-[1.25] font-semibold tracking-[-0.02em] [unicode-bidi:isolate]",
  jump: "flex h-[26px] shrink-0 items-center gap-2 rounded-[var(--radius)] border border-input bg-background px-2.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground",
  kbd: "rounded border border-input px-1 py-px font-mono text-[10.5px] leading-none text-subtle"
} as const;

export function SessionHeader(p: {
  trace: Trace;
  summary: SessionSummary;
  cost: TraceCost;
  embedded?: boolean;
  actions?: JSX.Element;
  onJump?: () => void;
}) {
  const speed = () => (p.summary.tokensPerSecond === undefined ? undefined : tps(p.summary.tokensPerSecond));
  const started = () => p.trace.session.startedAt ?? p.trace.events[0]?.ts;
  const failed = () => p.summary.failedTools ?? 0;
  const cost = () => costHeadline(p.cost.total);
  const costLabel = () => {
    const [h, r] = [cost(), p.cost.total.cacheHitRate];
    const note =
      (h.kind === "unavailable" || h.kind === "priced" ? h.note : undefined) ??
      (r === undefined ? undefined : t("cost.hitRate", { value: percent(r) }));
    return note ? `${t("cost.label")} · ${note}` : t("cost.label");
  };
  const costTitle = () => [costBasisText(p.cost.version), ...totalCostDetail(p.cost.total)].join("\n");
  const metrics = (c: boolean) => {
    const [s, h] = [p.summary, cost()];
    const m = (v: string, l: string, tone?: "default" | "failed" | "muted", title?: string, testId?: string) => (
      <Metric term compact={c} value={v} label={l} tone={tone} title={title} testId={testId} />
    );
    return (
      <>
        {m(
          fmt.formatOptional(s.durationMs, (v) => dur(v), dash()),
          t("workspace.duration")
        )}
        {m(numOpt(s.turns), cnt(s.turns, "workspace.turn", "workspace.turns"))}
        {m(numOpt(s.requests), cnt(s.requests, "workspace.request", "workspace.requests"))}
        {m(fmt.formatInOut(s.inputTokens, s.outputTokens, dash()), t("workspace.tokensInOut"))}
        {speed() && m(speed()!, t("speed.label"), undefined, t("speed.basis"), "session-speed")}
        {(!c || (s.compactions ?? 0) > 0) &&
          m(numOpt(s.compactions), cnt(s.compactions, "workspace.compaction", "workspace.compactions"))}
        {(!c || (s.subagents ?? 0) > 0) &&
          m(numOpt(s.subagents), cnt(s.subagents, "workspace.subagent", "workspace.subagents"))}
        {(!c || failed() > 0) &&
          m(
            numOpt(s.failedTools),
            cnt(s.failedTools, "workspace.failedTool", "workspace.failedTools"),
            failed() > 0 ? "failed" : "default"
          )}
        {m(h.value, costLabel(), h.kind === "unavailable" ? "muted" : "default", costTitle(), "session-cost")}
      </>
    );
  };
  return p.embedded ? (
    <section class={S.ehdr} aria-label={p.trace.session.title || t("common.session")} data-testid="embedded-header">
      <dl class="m-0 flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-1">{metrics(true)}</dl>
      {(p.actions || p.onJump) && (
        <div class="flex shrink-0 items-center gap-2">
          {p.actions}
          {p.onJump && (
            <Btn class={S.jump} data-testid="jump-to" aria-keyshortcuts="Meta+K Control+K" onClick={() => p.onJump?.()}>
              <span>{t("common.goToEvents")}</span>
              <kbd aria-hidden="true" class={S.kbd}>
                ⌘K
              </kbd>
            </Btn>
          )}
        </div>
      )}
    </section>
  ) : (
    <section class={S.hdr} aria-label={p.trace.session.title}>
      <div class="flex min-w-0 flex-col gap-2">
        <div class="flex min-w-0 items-center gap-2.5 text-[13px] text-muted-foreground">
          <AgentMark id={p.trace.agent} />
          <span class="shrink-0">{agentName(p.trace.agent)}</span>
          {p.trace.session.cwd && (
            <>
              <span class="text-subtle">·</span>
              <span class={S.cwd} dir="auto" title={p.trace.session.cwd}>
                {escapeBidi(p.trace.session.cwd)}
              </span>
            </>
          )}
          {started() && (
            <>
              <span class="text-subtle">·</span>
              <span class="shrink-0">{startText(started()!)}</span>
            </>
          )}
        </div>
        <h1 class={S.h1} dir="auto">
          {escapeBidi(p.trace.session.title || p.trace.session.id)}
        </h1>
      </div>
      <dl class="m-0 flex shrink-0 gap-[34px]">{metrics(false)}</dl>
    </section>
  );
}
