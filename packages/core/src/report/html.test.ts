import type { ReportTrace } from './build.ts'
import { describe, expect, it } from 'vite-plus/test'
import {
  injectReportData,
  jsonSafe,
  REPORT_DATA_PLACEHOLDER,
  REPORT_ELEMENT_ID,
  reportCspMeta,
  reportFilename,
  scriptSafe,
} from './html.ts'

function sampleReport(text: string): ReportTrace {
  return {
    trace: {
      schema: 'estela',
      agent: 'dsh',
      session: { id: 'sess-1' },
      capabilities: [],
      agents: [{ id: 'main' }],
      events: [
        {
          id: 'e-1',
          seq: 1,
          ts: 1767225601000,
          kind: 'user',
          payload: { text },
          source: { file: '0', offset: 0, length: 10, line: 1 },
        },
      ],
      skipped: [],
    },
    summary: { turns: 1 },
    events: [],
    total: 1,
    truncated: false,
    locale: 'en',
  }
}

describe('report html helpers', () => {
  it('escapes script and HTML comment sequences in scriptSafe and jsonSafe', () => {
    expect(scriptSafe('const a = "</script><!--";')).toBe('const a = "<\\/script><\\!--";')
    const raw = { html: '</script><!--<script>alert(1)</script>' }
    const encoded = jsonSafe(raw)
    expect(encoded).not.toContain('</')
    expect(encoded).not.toContain('<!--')
    expect(encoded).toContain('<\\/script><\\u0021--')
    expect(JSON.parse(encoded)).toEqual(raw)
  })

  it('builds a strict file:// CSP meta tag pinned to the script sha256 hash', () => {
    const meta = reportCspMeta('abc123==')
    expect(meta).toContain(`script-src 'sha256-abc123=='`)
    expect(meta).toContain(`default-src 'none'`)
    expect(meta).toContain(`connect-src 'none'`)
    expect(meta).toContain(`base-uri 'none'`)
    expect(meta).toContain(`object-src 'none'`)
    expect(meta).toContain(`form-action 'none'`)
  })

  it('splices report JSON at the placeholder without interpreting $ replacement patterns', () => {
    const special = "price $& $$ $` $' $1 </script><!-- end"
    const template = `<!doctype html><html><body><div id="app"></div>${REPORT_DATA_PLACEHOLDER}<script type="module"></script></body></html>`
    const html = injectReportData(template, sampleReport(special))

    expect(html).not.toContain(REPORT_DATA_PLACEHOLDER)
    const prefix = `<script type="application/json" id="${REPORT_ELEMENT_ID}">`
    const start = html.indexOf(prefix)
    expect(start).toBeGreaterThan(-1)
    const end = html.indexOf('</script>', start + prefix.length)
    expect(end).toBeGreaterThan(start)
    const parsed = JSON.parse(html.slice(start + prefix.length, end)) as ReportTrace
    expect(parsed.trace.events[0]?.kind).toBe('user')
    if (parsed.trace.events[0]?.kind === 'user') {
      expect(parsed.trace.events[0].payload.text).toBe(special)
    }
  })

  it('throws when the report shell template lacks the placeholder', () => {
    expect(() => injectReportData('<!doctype html><html><body></body></html>', sampleReport('hi'))).toThrow(
      REPORT_DATA_PLACEHOLDER,
    )
  })

  it('sanitizes session ids into safe report filenames', () => {
    expect(reportFilename('sess-42_abc')).toBe('estela-report-sess-42_abc.html')
    expect(reportFilename('~/dir/my session:id?v=1')).toBe('estela-report-dir-my-session-id-v-1.html')
    expect(reportFilename('///...')).toBe('estela-report-session.html')
    expect(reportFilename('')).toBe('estela-report-session.html')
    expect(reportFilename(`${'a'.repeat(47)}--tail`)).toBe(`estela-report-${'a'.repeat(47)}.html`)
    expect(reportFilename('x'.repeat(80))).toBe(`estela-report-${'x'.repeat(48)}.html`)
  })
})
