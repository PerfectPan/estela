import { render } from "solid-js/web";
import { applyLocale, preferredLocale } from "@/i18n/locale.ts";
import { reportTrace } from "@/shell/report.ts";
import { initTheme, TopBar } from "@/shell/top-bar.tsx";
import "@/styles.css";
import { Workspace } from "@/workspace/workspace.tsx";

/** Boots a standalone report-only page without DevFrame, the session browser, or session comparison. */
export function mountReport(rootId = "app"): void {
  initTheme();
  const report = reportTrace();
  applyLocale(report?.locale ?? preferredLocale());
  const root = document.getElementById(rootId);
  if (!root) {
    throw new Error(`#${rootId} mount node missing from report-shell.html`);
  }
  if (report) {
    render(
      () => (
        <Workspace
          mode="report"
          report={report}
          topBar={(crumbs, onJump) => <TopBar crumbs={crumbs()} report onJump={onJump} />}
        />
      ),
      root
    );
  }
}
