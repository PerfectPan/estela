import { render } from 'solid-js/web'
import { applyLocale, preferredLocale } from '@/i18n/locale.ts'
import { reportTrace } from '@/shell/report.ts'
import { initTheme } from '@/shell/theme.ts'
import '@/styles.css'
import { Workspace } from '@/workspace/workspace.tsx'

/**
 * Boots a standalone report-only page without DevFrame, the session browser, or session comparison.
 * Reads `<script type="application/json" id="report-trace">` and mounts `<Workspace>` into `#app`.
 */
export function mountReport(rootId = 'app'): void {
  initTheme()
  const report = reportTrace()
  // A report opens in the language it was exported in; the switch still works.
  applyLocale(report?.locale ?? preferredLocale())

  const root = document.getElementById(rootId)
  if (!root) {
    throw new Error(`#${rootId} mount node missing from report-shell.html`)
  }

  if (report) {
    render(() => <Workspace traceId="" report={report} />, root)
  }
}
