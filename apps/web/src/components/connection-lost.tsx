import { translate as t } from "@/i18n/locale.ts";
import { Reload } from "./reload.tsx";

const LOST_COMPACT = "flex shrink-0 items-center gap-3 border-b border-border bg-secondary px-5 py-2 text-[13px]";

export function ConnectionLost(props: { compact?: boolean }) {
  const cls = () => (props.compact ? LOST_COMPACT : "flex flex-col items-start gap-3 text-[13px]");
  return (
    <div class={cls()} role="alert" data-testid="connection-lost">
      <span class="text-foreground">{t("common.connectionLost")}</span>
      <Reload />
    </div>
  );
}
