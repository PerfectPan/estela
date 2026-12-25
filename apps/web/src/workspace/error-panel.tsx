import { agentName } from "@/components/agents.ts";
import { Btn } from "@/components/btn.tsx";
import { ConnectionLost } from "@/components/connection-lost.tsx";
import { UnknownFormatHint } from "@/components/unknown-format-hint.tsx";
import { translate as t } from "@/i18n/locale.ts";
import type { LoadFailure } from "./model/load-session.ts";

const S = {
  err: "flex flex-1 flex-col items-start gap-4 px-6 py-10",
  box: "m-0 grid max-w-3xl grid-cols-[max-content_1fr] gap-x-5 gap-y-1.5 rounded-lg border border-border bg-secondary px-4 py-3 text-[13px]",
  retry: "rounded-md border border-input px-2.5 py-1 text-[12.5px] text-foreground hover:bg-accent"
} as const;

export function ErrorPanel(props: { failure: LoadFailure; onRetry: () => void; embedded?: boolean }) {
  return (
    <>
      {(() => {
        const f = props.failure;
        if (f.kind === "no-log") {
          return (
            <div class="grid flex-1 place-items-center px-6" data-testid="no-log">
              <p class="m-0 text-[13px] text-muted-foreground">{t("workspace.noLog")}</p>
            </div>
          );
        }
        return (
          <div class={S.err} data-testid="load-error">
            <h1 class="m-0 text-[22px] font-semibold">{t("workspace.couldNotOpen")}</h1>
            {f.kind === "lost" ? (
              props.embedded ? (
                <div class="flex flex-col items-start gap-3 text-[13px]" role="alert">
                  <span class="text-foreground">{t("common.connectionLost")}</span>
                  <Btn class={S.retry} onClick={() => props.onRetry()}>
                    {t("workspace.retry")}
                  </Btn>
                </div>
              ) : (
                <ConnectionLost />
              )
            ) : (
              <>
                <dl class={S.box}>
                  {f.kind === "parse" && (
                    <>
                      <dt class="text-subtle">{t("workspace.errorAgent")}</dt>
                      <dd class="m-0 text-foreground">{agentName(f.agent)}</dd>
                      <dt class="text-subtle">{t("workspace.errorFile")}</dt>
                      <dd class="m-0 font-mono text-[12px] break-all text-foreground">{f.file}</dd>
                      <dt class="text-subtle">{t("workspace.errorLine")}</dt>
                      <dd class="m-0 font-mono text-[12px] text-foreground">{f.line}</dd>
                    </>
                  )}
                  <dt class="text-subtle">{t("workspace.errorReason")}</dt>
                  <dd class="m-0 break-words whitespace-pre-wrap text-muted-foreground">{f.reason}</dd>
                </dl>
                <UnknownFormatHint reason={f.reason} />
                <div class="flex items-center gap-4 text-[13px]">
                  {!props.embedded && (
                    <a href="#/" class="text-link hover:underline">
                      {t("workspace.back")}
                    </a>
                  )}
                  <Btn class="text-muted-foreground hover:text-foreground" onClick={() => props.onRetry()}>
                    {t("workspace.retry")}
                  </Btn>
                </div>
              </>
            )}
          </div>
        );
      })()}
    </>
  );
}
