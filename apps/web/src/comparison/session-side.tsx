import type { SessionComparison } from "@rivus/estela-kernel";
import { For, Show } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { dash, num, startText } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { escapeBidi } from "@/lib/event-text.ts";
import { connectionLost } from "@/shell/client.ts";
import type { createSessionLoad } from "@/workspace/model/load-session.ts";
import { LoadingPanel } from "@/workspace/loading-panel.tsx";
import { ACTION_BUTTON } from "./session-picker.tsx";

type LoadState = ReturnType<ReturnType<typeof createSessionLoad>["state"]>;
export type ComparisonLoad = {
  traceId: string;
  state: () => LoadState | undefined;
  session: () => Extract<LoadState, { status: "ready" }>["session"] | undefined;
  start: () => void;
  retry: () => void;
};
type Info = SessionComparison["a"];
const capLabel = (k: Info["capabilities"][number]) =>
  c(k === "requests" ? "requestsCapability" : k === "subagents" ? "subagentsCapability" : k);
const S = {
  side: "min-w-0 break-words max-[980px]:[&+&]:border-t max-[980px]:[&+&]:border-border max-[980px]:[&+&]:pt-3 [&_[data-testid=loading]]:mt-[18px] [&_[data-testid=loading]]:grid-cols-[minmax(0,1fr)] [&_[data-testid=loading]]:p-0",
  badge:
    "grid size-[25px] shrink-0 place-items-center rounded-md border border-[var(--selection-ring)] bg-selection font-mono",
  h2: "mt-[9px] mb-[5px] text-[21px] font-semibold leading-[1.35] tracking-[-0.01em]",
  note: "mt-2 text-[12px] leading-normal text-muted-foreground",
  meta: "mt-2 max-h-[108px] overflow-y-auto text-[12px] leading-normal text-muted-foreground [&_bdi]:font-mono [&_bdi]:text-foreground [&>div>span]:me-1"
} as const;

export function SessionSide(p: {
  side: "A" | "B";
  load: ComparisonLoad;
  info: Info | undefined;
  onChange: () => void;
}) {
  const id = () => p.load.traceId;
  const renderBody = () => {
    const s = p.load.state();
    if (!s) {
      return (
        <p role="status" class={S.note}>
          {c("queued")}
        </p>
      );
    }
    if (s.status === "loading") {
      return <LoadingPanel bytesRead={s.bytesRead} totalBytes={s.totalBytes} />;
    }
    if (s.status === "error") {
      const d = s.failure;
      const reason =
        d.kind === "lost"
          ? t("common.connectionLost")
          : d.kind === "no-log"
            ? t("workspace.noLog")
            : d.kind === "parse"
              ? escapeBidi(`${d.agent}: ${d.file}:${d.line}: ${d.reason}`)
              : d.reason.includes("unknown trace id:")
                ? c("missing")
                : escapeBidi(d.reason);
      return (
        <div role="alert">
          <h2 class={S.h2}>{t("workspace.couldNotOpen")}</h2>
          <p class={S.note}>
            <bdi dir="auto">{reason}</bdi>
          </p>
          {!connectionLost() && (
            <Btn class={`${ACTION_BUTTON} mt-2.5`} onClick={() => p.load.retry()}>
              {t("workspace.retry")}
            </Btn>
          )}
        </div>
      );
    }
    const [sess, info] = [s.session, p.info];
    const title = escapeBidi(sess.trace.session.title || dash());
    return (
      <>
        <h2 class={`${S.h2} truncate`} title={title}>
          <bdi dir="auto">{title}</bdi>
        </h2>
        <div class="flex gap-2.5 font-mono text-[12px] text-muted-foreground">
          <bdi class="truncate" dir="auto" title={escapeBidi(sess.trace.session.cwd || "")}>
            {escapeBidi(sess.trace.session.cwd || dash())}
          </bdi>
          <span title={id()}>{id().slice(0, 8)}</span>
        </div>
        {info && (
          <div class={S.meta}>
            <div>
              <span>{c("models")}</span>{" "}
              <For each={info.models} fallback={dash()}>
                {(m, i) => (
                  <>
                    {i() > 0 ? t("inspector.listSeparator") : ""}
                    <bdi dir="auto">{escapeBidi(m)}</bdi>
                  </>
                )}
              </For>
            </div>
            {info.unique.length > 0 && (
              <div>
                <span>{c("unique", { side: p.side })}</span>{" "}
                {info.unique.map(capLabel).join(t("inspector.listSeparator"))}
              </div>
            )}
            {info.aggregates > 0 && <div>{c("aggregates", { count: num(info.aggregates) })}</div>}
            {info.unpairedResults > 0 && <div>{c("unpaired", { count: num(info.unpairedResults) })}</div>}
            {info.skipped > 0 && <div>{c("skipped", { count: num(info.skipped) })}</div>}
          </div>
        )}
      </>
    );
  };
  return (
    <section class={S.side} aria-label={p.side}>
      <div class="flex items-center gap-2.5">
        <strong class={S.badge}>{p.side}</strong>
        <Show
          when={p.load.session()}
          fallback={<span class="font-mono text-muted-foreground">{id().slice(0, 8)}</span>}
        >
          {(sess) => (
            <span class="min-w-0 truncate">
              <bdi dir="auto">{escapeBidi(sess().trace.agent)}</bdi>
              <Show when={sess().trace.agentVersion}>
                {(ver) => (
                  <>
                    {" "}
                    <bdi dir="auto">{escapeBidi(ver())}</bdi>
                  </>
                )}
              </Show>
              {p.info?.startedAt && <span class="text-muted-foreground"> · {startText(p.info.startedAt)}</span>}
            </span>
          )}
        </Show>
        <div class="ml-auto flex shrink-0 items-center gap-2">
          {p.load.session() && (
            <a class={ACTION_BUTTON} href={`#/s/${id()}`}>
              {c("open", { side: p.side })}
            </a>
          )}
          <Btn class={ACTION_BUTTON} disabled={connectionLost()} aria-haspopup="dialog" onClick={p.onChange}>
            {c("change", { side: p.side })}
          </Btn>
        </div>
      </div>
      {renderBody()}
    </section>
  );
}
