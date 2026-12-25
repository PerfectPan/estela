import type { ReportTrace } from "./build.ts";

export const REPORT_ELEMENT_ID = "report-trace";

/** @internal */
export const REPORT_DATA_PLACEHOLDER = "<!--ESTELA_REPORT_DATA-->";

/** Escapes `</` and `<!--` so text cannot break out of an HTML `<script>` or `<style>` element. */
export const scriptSafe = (text: string): string => text.replaceAll("</", "<\\/").replaceAll("<!--", "<\\!--");

/** Serializes JSON safe to embed in HTML `<script>`, escaping `</` and `<!--` via JSON string escapes. */
export const jsonSafe = (value: unknown): string =>
  JSON.stringify(value).replaceAll("</", "<\\/").replaceAll("<!--", "<\\u0021--");

export const reportCspMeta = (scriptHashBase64: string): string =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHashBase64}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'" />`;

export function injectReportData(templateHtml: string, report: ReportTrace): string {
  if (!templateHtml.includes(REPORT_DATA_PLACEHOLDER)) {
    throw new Error(`report shell template is missing ${REPORT_DATA_PLACEHOLDER}`);
  }
  const tag = `<script type="application/json" id="${REPORT_ELEMENT_ID}">${jsonSafe(report)}</script>`;
  // Replacer function: `$` in the serialized report must not be read as a replacement pattern.
  return templateHtml.replace(REPORT_DATA_PLACEHOLDER, () => tag);
}

export function reportFilename(sessionId: string): string {
  const sanitized = sessionId
    .replaceAll(/[^A-Za-z0-9_-]/g, "-")
    .replaceAll(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return `estela-report-${sanitized || "session"}.html`;
}
