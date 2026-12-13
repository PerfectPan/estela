import type { ReportTrace } from './build.ts'

/** The `<script type="application/json">` id the SPA looks for (`apps/web/src/shell/report.ts`). */
export const REPORT_ELEMENT_ID = 'report-trace'

/**
 * Placeholder inside a pre-baked report shell HTML template where `injectReportData` splices the report JSON tag.
 * @internal
 */
export const REPORT_DATA_PLACEHOLDER = '<!--ESTELA_REPORT_DATA-->'

/**
 * Text that stays inside its `<script>` or `<style>` element: `</` and `<!--` are the only
 * sequences that end or change HTML's script data state. In JavaScript and CSS a backslash
 * before `/` or `!` means the same character.
 */
export function scriptSafe(text: string): string {
  return text.replaceAll('</', '<\\/').replaceAll('<!--', '<\\!--')
}

/** The same for JSON, where both sequences can only sit inside strings: `\/` and `\u0021` are JSON escapes. */
export function jsonSafe(value: unknown): string {
  return JSON.stringify(value).replaceAll('</', '<\\/').replaceAll('<!--', '<\\u0021--')
}

/** Strict Content-Security-Policy meta tag for a self-contained `file://` report with one inlined module script. */
export function reportCspMeta(scriptHashBase64: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHashBase64}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'" />`
}

/**
 * Splices `report` as `<script type="application/json" id="report-trace">` into a pre-baked report
 * shell HTML template at `REPORT_DATA_PLACEHOLDER`. Throws if the placeholder is missing.
 */
export function injectReportData(templateHtml: string, report: ReportTrace): string {
  if (!templateHtml.includes(REPORT_DATA_PLACEHOLDER)) {
    throw new Error(`report shell template is missing ${REPORT_DATA_PLACEHOLDER}`)
  }
  const tag = `<script type="application/json" id="${REPORT_ELEMENT_ID}">${jsonSafe(report)}</script>`
  // Replacer function: `$` in the serialized report must not be read as a replacement pattern.
  return templateHtml.replace(REPORT_DATA_PLACEHOLDER, () => tag)
}

/** Safe downloadable HTML filename for one session id, e.g. `estela-report-sess-1.html`. */
export function reportFilename(sessionId: string): string {
  const sanitized = sessionId
    .replaceAll(/[^A-Za-z0-9_-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '')
  return `estela-report-${sanitized || 'session'}.html`
}
