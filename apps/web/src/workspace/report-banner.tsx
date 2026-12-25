import type { ReportTrace } from "@rivus/estela-core";
import { num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";

const BANNER_CLS =
  "flex shrink-0 flex-col gap-0.5 border-b border-border bg-secondary px-5 py-1.5 text-[12px] text-muted-foreground";

export function ReportBanner(props: { report: ReportTrace }) {
  const trunc = () =>
    t("report.truncated", {
      included: num(props.report.events.length),
      total: num(props.report.total)
    });
  return (
    <div class={BANNER_CLS} role="note" data-testid="report-banner">
      <span>{t("report.banner")}</span>
      {props.report.truncated && <span data-testid="report-truncated">{trunc()}</span>}
    </div>
  );
}
