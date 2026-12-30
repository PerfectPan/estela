import type { AgentListEntry, SessionContentHit, SessionListRow } from "@rivus/estela-core";
import { AgentMark } from "@/components/agent-mark.tsx";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { Metric } from "@/components/metric.tsx";
import { UnknownFormatHint } from "@/components/unknown-format-hint.tsx";
import { dash, dur, numOpt, tps } from "@/i18n/locale-format.ts";
import { locale, translate as t } from "@/i18n/locale.ts";
import { costBasisText, listCostText } from "@/lib/cost-text.ts";
import { unwrapDisplayPrompt } from "@/lib/event-text.ts";
import * as fmt from "@/lib/format.ts";
import { contentMatch } from "./content-match.tsx";
import { PreviewShape } from "./preview-shape.tsx";

const S = {
  title: "m-0 text-[19px] font-semibold leading-[1.3] tracking-[-0.01em] [overflow-wrap:anywhere]",
  errBox: "flex flex-col gap-1.5 rounded-lg border border-border bg-background p-3 text-[12.5px]",
  open: "flex h-10 shrink-0 items-center justify-center gap-2 rounded-[9px] bg-foreground text-[14px] font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40",
  body: "m-0 text-[13.5px] leading-[1.55] text-foreground [overflow-wrap:anywhere]"
} as const;

export function SessionPreview(props: {
  row: SessionListRow;
  agents: AgentListEntry[];
  pricesVersion?: string;
  now: number;
  hit?: SessionContentHit;
  onOpen: (traceId: string) => void;
}) {
  const ready = () => (props.row.state === "ready" ? props.row : undefined);
  const failed = () => (props.row.state === "failed" ? props.row.error : undefined);
  const agent = () => props.agents.find((a) => a.id === props.row.agent)?.displayName ?? props.row.agent;
  const when = () => (props.row.lastActiveAt ? fmt.formatWhen(props.row.lastActiveAt, locale(), props.now) : "");
  const pair = (a: string, b: string) => (a === dash() && b === dash() ? dash() : `${a} · ${b}`);
  const speed = () => {
    const r = ready()?.tokensPerSecond;
    return r != null && Number.isFinite(r) && r >= 0 ? tps(r) : undefined;
  };
  const shape = () => ready()?.shape ?? [];
  const hitLabel = (k: SessionContentHit["kind"]) =>
    t(
      k === "assistant"
        ? "inspector.titles.reply"
        : k === "reasoning"
          ? "inspector.titles.reasoning"
          : "browser.toolResult"
    );
  const m = (v: string, l: string, tone?: "default" | "muted", title?: string, testId?: string) => (
    <Metric value={v} label={l} tone={tone} title={title} testId={testId} />
  );
  const duration = () => fmt.formatOptional(ready()?.durationMs, dur, dash());
  const costTone = () => (ready()?.requests && ready()?.cost?.status === "none" ? "muted" : "default");
  const costTip = () => (props.pricesVersion === undefined ? undefined : costBasisText(props.pricesVersion));

  return (
    <>
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <AgentMark id={props.row.agent} />
          <span class="text-[12.5px] text-muted-foreground">{[agent(), when()].filter(Boolean).join(" · ")}</span>
        </div>
        <h2 class={S.title}>
          {(props.row.title && unwrapDisplayPrompt(props.row.title)) || (failed() ? t("common.couldNotRead") : dash())}
        </h2>
        {props.row.cwd && (
          <span class="font-mono text-[12px] text-subtle [overflow-wrap:anywhere]">{props.row.cwd}</span>
        )}
      </div>
      {failed() && (
        <div class={S.errBox} data-testid="read-error">
          <span class="font-semibold text-foreground">{t("common.couldNotRead")}</span>
          {failed()!.file && (
            <span class="font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">
              {failed()!.file}
              {failed()!.line !== undefined ? ` · ${t("common.line", { line: failed()!.line! })}` : ""}
            </span>
          )}
          <span class="text-muted-foreground [overflow-wrap:anywhere]">{failed()!.reason}</span>
          <UnknownFormatHint reason={failed()!.reason} />
        </div>
      )}
      <PreviewShape state={props.row.state} shape={shape()} />
      <div class="grid grid-cols-2 gap-x-3 gap-y-4">
        {m(duration(), t("browser.durationLabel"))}
        {m(numOpt(ready()?.requests), t("browser.requestsLabel"))}
        {m(fmt.formatInOut(ready()?.inputTokens, ready()?.outputTokens, dash()), t("browser.tokensInOut"))}
        {speed() && m(speed()!, t("speed.label"), undefined, t("speed.basis"), "list-speed")}
        {m(pair(numOpt(ready()?.compactions), numOpt(ready()?.subagents)), t("browser.compactionsSubagents"))}
        {m(listCostText(ready()?.requests, ready()?.cost), t("cost.label"), costTone(), costTip(), "list-cost")}
      </div>
      {props.hit ? (
        <div class="flex flex-col gap-2" data-testid="content-match">
          <span class="section-label text-muted-foreground">{hitLabel(props.hit.kind)}</span>
          <p class={`${S.body} whitespace-pre-wrap`}>{contentMatch(props.hit)}</p>
        </div>
      ) : (
        props.row.firstPrompt && (
          <div class="flex min-h-0 flex-col gap-2">
            <span class="section-label text-muted-foreground">{t("browser.firstPrompt")}</span>
            <p class={`${S.body} line-clamp-[9] whitespace-pre-line`}>{unwrapDisplayPrompt(props.row.firstPrompt)}</p>
          </div>
        )
      )}
      <Btn disabled={props.row.state === "failed"} class={S.open} onClick={() => props.onOpen(props.row.traceId)}>
        {t(props.hit ? "browser.openMatch" : "common.openSession")}
        <Icon name="arrowRight" size={15} />
      </Btn>
    </>
  );
}
