import type { SessionListRow } from "@rivus/estela-core";
import type { JSX } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { browserText as b } from "@/i18n/browser.ts";
import { translate as t } from "@/i18n/locale.ts";
import { escapeBidi, unwrapDisplayPrompt } from "@/lib/event-text.ts";

const S = {
  bar: "flex shrink-0 items-center justify-between gap-3 border-t border-border bg-secondary px-3 py-2 sm:px-[18px] xl:hidden",
  open: "flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-medium whitespace-nowrap text-primary-foreground hover:bg-primary/90"
} as const;

export function MobileSessionBar(props: {
  row: SessionListRow;
  hasHit: boolean;
  onOpen: (traceId: string) => void;
  action?: JSX.Element;
}) {
  const title = () =>
    escapeBidi(
      (props.row.title && unwrapDisplayPrompt(props.row.title)) ||
        (props.row.firstPrompt && unwrapDisplayPrompt(props.row.firstPrompt)) ||
        t("common.untitledSession")
    );
  return (
    <div class={S.bar} data-testid="mobile-session-bar">
      {props.row.state === "failed" ? (
        <p class="m-0 min-w-0 flex-1 truncate text-[12.5px] text-destructive" role="alert">
          {t("common.couldNotRead")}: {escapeBidi(props.row.error.reason)}
        </p>
      ) : (
        <>
          <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground" dir="auto">
            {title()}
          </span>
          <div class="flex shrink-0 items-center gap-2">
            <Btn class={S.open} onClick={() => props.onOpen(props.row.traceId)}>
              {props.hasHit ? b("openMatch") : t("common.openSession")}
              <Icon name="arrowRight" size={14} />
            </Btn>
            {props.action}
          </div>
        </>
      )}
    </div>
  );
}
