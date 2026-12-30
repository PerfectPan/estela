import type { SessionListRow } from "@rivus/estela-core";
import { Icon } from "@/components/icon.tsx";
import { browserPlural, browserText as b } from "@/i18n/browser.ts";

export function RowBadges(props: { ready: Extract<SessionListRow, { state: "ready" }> | undefined }) {
  return (
    <div class="hidden w-16 shrink-0 items-center gap-2 sm:flex">
      {(props.ready?.compactions ?? 0) > 0 && (
        <span role="img" aria-label={b("hasCompaction")} title={b("hasCompaction")} class="text-muted-foreground">
          <Icon name="compact" />
        </span>
      )}
      {(props.ready?.subagents ?? 0) > 0 && (
        <span role="img" aria-label={b("hasSubagents")} title={b("hasSubagents")} class="text-[var(--kind-subagent)]">
          <Icon name="subagent" />
        </span>
      )}
      {(props.ready?.failedTools ?? 0) > 0 && (
        <span
          role="img"
          aria-label={browserPlural(props.ready!.failedTools!, "failedToolsOne", "failedTools")}
          class="flex items-center gap-[3px] text-destructive"
          title={browserPlural(props.ready!.failedTools!, "failedToolsOne", "failedTools")}
        >
          <Icon name="warning" size={13} />
          <span class="font-mono text-[11px]">{props.ready!.failedTools}</span>
        </span>
      )}
    </div>
  );
}
