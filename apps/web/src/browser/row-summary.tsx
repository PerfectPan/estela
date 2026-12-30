import type { SessionContentHit, SessionListRow } from "@rivus/estela-core";
import { dash } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { unwrapDisplayPrompt } from "@/lib/event-text.ts";
import { contentMatch } from "./content-match.tsx";

function rowSubtitle(row: SessionListRow): string | undefined {
  if (row.state !== "failed") {
    return row.cwd;
  }
  return row.title ? `${t("common.couldNotRead")}: ${row.error.reason}` : row.error.reason;
}

export function RowSummary(props: { row: SessionListRow; agentName: string; hit: SessionContentHit | undefined }) {
  const failed = () => props.row.state === "failed";
  const sub = () => rowSubtitle(props.row);
  return (
    <div class="flex min-w-0 flex-1 flex-col gap-[3px]">
      <span
        class={`truncate text-[14px] ${failed() && !props.row.title ? "text-muted-foreground" : "text-foreground"}`}
      >
        {(props.row.title && unwrapDisplayPrompt(props.row.title)) || (failed() ? t("common.couldNotRead") : dash())}
      </span>
      <span class="truncate text-[12px] text-subtle">
        {props.hit ? (
          contentMatch(props.hit)
        ) : (
          <>
            {props.agentName}
            {sub() && (
              <>
                {" "}
                · <span class={failed() ? "" : "font-mono"}>{sub()}</span>
              </>
            )}
          </>
        )}
      </span>
    </div>
  );
}
