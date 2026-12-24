import type { SessionListRow } from "@rivus/estela-core";
import { Icon } from "@/components/icon.tsx";
import { plural, translate as t } from "@/i18n/locale.ts";

export function RowBadges(props: { ready: Extract<SessionListRow, { state: "ready" }> | undefined }) {
  return (
    <div class="flex w-16 shrink-0 items-center gap-2">
      {(props.ready?.compactions ?? 0) > 0 && (
        <span title={t("browser.hasCompaction")} class="text-muted-foreground">
          <Icon name="compact" />
        </span>
      )}
      {(props.ready?.subagents ?? 0) > 0 && (
        <span title={t("browser.hasSubagents")} class="text-[var(--kind-subagent)]">
          <Icon name="subagent" />
        </span>
      )}
      {(props.ready?.failedTools ?? 0) > 0 && (
        <span
          class="flex items-center gap-[3px] text-destructive"
          title={plural(props.ready!.failedTools!, "browser.failedToolsOne", "browser.failedTools")}
        >
          <Icon name="warning" size={13} />
          <span class="font-mono text-[11px]">{props.ready!.failedTools}</span>
        </span>
      )}
    </div>
  );
}
