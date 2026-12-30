import type { ReportTrace } from "./build.ts";
import { describe, expect, it } from "vite-plus/test";
import { evOf, traceOf } from "../../test/support/store-fixture.ts";
import {
  injectReportData,
  jsonSafe,
  REPORT_DATA_PLACEHOLDER,
  REPORT_ELEMENT_ID,
  reportCspMeta,
  reportFilename,
  scriptSafe
} from "./html.ts";

const reportOf = (text: string): ReportTrace => ({
  trace: traceOf([evOf("e-1", 1, text, "0")], { agent: "dsh", session: { id: "sess-1" } }),
  summary: { turns: 1 },
  events: [],
  total: 1,
  truncated: false,
  locale: "en"
});

describe("report html helpers", () => {
  it("escapes script/comment closers, builds strict file:// CSP, injects without $ expansion, and sanitizes filenames", () => {
    expect(scriptSafe('const a = "</script><!--\x001";')).toBe('const a = "<\\/script><\\!--\\x001";');
    const raw = { html: "</script><!--<script>alert(1)</script>" };
    const encoded = jsonSafe(raw);
    expect(encoded).toContain("<\\/script><\\u0021--");
    expect(encoded).not.toContain("</");
    expect(encoded).not.toContain("<!--");
    expect(JSON.parse(encoded)).toEqual(raw);

    const meta = reportCspMeta("abc123==");
    for (const d of [
      `script-src 'sha256-abc123=='`,
      `default-src 'none'`,
      `connect-src 'none'`,
      `base-uri 'none'`,
      `object-src 'none'`,
      `form-action 'none'`
    ]) {
      expect(meta).toContain(d);
    }

    const special = "price $& $$ $` $' $1 </script><!-- end";
    const tpl = `<html><body>${REPORT_DATA_PLACEHOLDER}<script></script></body></html>`;
    const html = injectReportData(tpl, reportOf(special));
    expect(html).not.toContain(REPORT_DATA_PLACEHOLDER);
    const pre = `<script type="application/json" id="${REPORT_ELEMENT_ID}">`;
    const start = html.indexOf(pre) + pre.length;
    const parsed = JSON.parse(html.slice(start, html.indexOf("</script>", start))) as ReportTrace;
    expect(parsed.trace.events[0]?.kind === "user" && parsed.trace.events[0].payload.text).toBe(special);
    expect(() => injectReportData("<html><body></body></html>", reportOf("hi"))).toThrow(REPORT_DATA_PLACEHOLDER);

    expect(reportFilename("sess-42_abc")).toBe("estela-report-sess-42_abc.html");
    expect(reportFilename("~/dir/my session:id?v=1")).toBe("estela-report-dir-my-session-id-v-1.html");
    expect(reportFilename("///...")).toBe("estela-report-session.html");
    expect(reportFilename("")).toBe("estela-report-session.html");
    expect(reportFilename(`${"a".repeat(47)}--tail`)).toBe(`estela-report-${"a".repeat(47)}.html`);
    expect(reportFilename("x".repeat(80))).toBe(`estela-report-${"x".repeat(48)}.html`);
  });
});
