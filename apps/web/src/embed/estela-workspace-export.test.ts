// @vitest-environment happy-dom
import type { ReportLocale, TraceViewResult } from '@rivus/estela-core'
import type { WorkspaceReportResult, WorkspaceSource } from './source.ts'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { applyLocale } from '@/i18n/locale.ts'
import { sample } from '../../test/support/ledger-trace.ts'
import { defineEstelaWorkspace, ESTELA_WORKSPACE_TAG, EstelaWorkspaceElement } from './index.ts'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function viewResult(traceId = 'trace-1'): TraceViewResult {
  return {
    traceId,
    trace: sample(),
    summary: { turns: 2, requests: 2 },
    bytes: 512,
  }
}

function mountElement(source: WorkspaceSource, attrs: Record<string, string> = {}): EstelaWorkspaceElement {
  const el = document.createElement(ESTELA_WORKSPACE_TAG)
  if (!(el instanceof EstelaWorkspaceElement)) {
    throw new TypeError(`expected ${ESTELA_WORKSPACE_TAG} to be an EstelaWorkspaceElement`)
  }
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, value)
  }
  el.source = source
  document.body.append(el)
  return el
}

beforeAll(() => {
  defineEstelaWorkspace()
})

afterEach(() => {
  document.body.innerHTML = ''
  for (const style of document.querySelectorAll('style[data-estela-shared]')) {
    style.remove()
  }
  applyLocale('en', document.createElement('div'))
})

describe('<estela-workspace> export report', () => {
  it('renders Export report alongside Go to events, shows exporting and downloaded states, and forwards traceId and locale', async () => {
    let resolveExport!: (value: WorkspaceReportResult) => void
    const exportReport = vi.fn<(traceId: string, locale: ReportLocale) => Promise<WorkspaceReportResult>>(
      (_traceId, _locale) =>
        new Promise<WorkspaceReportResult>(resolve => {
          resolveExport = resolve
        }),
    )

    const el = mountElement(
      {
        open: async () => viewResult('trace-abc'),
        event: async () => {
          throw new Error('unexpected event')
        },
        exportReport,
      },
      { lang: 'zh-CN' },
    )
    await tick()

    const shadow = el.shadowRoot!
    const header = shadow.querySelector('[data-testid="embedded-header"]')
    expect(header).not.toBeNull()
    const button = header!.querySelector<HTMLButtonElement>('[data-testid="export-report"]')
    expect(button).not.toBeNull()
    expect(header!.querySelector('[data-testid="jump-to"]')).not.toBeNull()
    expect(button!.textContent).toContain('导出报告')
    expect(button!.disabled).toBe(false)

    button!.click()
    await tick()

    expect(exportReport).toHaveBeenCalledWith('trace-abc', 'zh-CN')
    expect(button!.disabled).toBe(true)
    expect(button!.textContent).toContain('正在导出…')

    resolveExport({
      filename: 'estela-report-demo.html',
      truncated: true,
      events: 2000,
      total: 2500,
    })
    await tick()

    expect(button!.disabled).toBe(false)
    expect(button!.textContent).toContain('导出报告')
    const status = shadow.querySelector('[data-testid="export-report-status"]')
    expect(status?.textContent).toContain('已下载 estela-report-demo.html')
    expect(status?.getAttribute('title')).toContain('2,000')
    expect(status?.getAttribute('title')).toContain('2,500')
  })

  it('shows an inline error without replacing the workspace and passes the latest traceId after live refresh', async () => {
    let notify: (() => void) | undefined
    let refreshed = false
    let attempt = 0
    const exportReport = vi.fn<(traceId: string, locale: ReportLocale) => Promise<WorkspaceReportResult>>(async () => {
      attempt += 1
      if (attempt === 1) {
        throw new Error('snapshot changed')
      }
      return { filename: 'estela-report-v2.html', truncated: false, events: 5, total: 5 }
    })

    const el = mountElement({
      open: async () => viewResult('trace-v1'),
      refresh: async () => (refreshed ? viewResult('trace-v2') : undefined),
      event: async () => {
        throw new Error('unexpected event')
      },
      subscribe: onUpdate => {
        notify = onUpdate
        return () => {}
      },
      exportReport,
    })
    await tick()

    const shadow = el.shadowRoot!
    const button = shadow.querySelector<HTMLButtonElement>('[data-testid="export-report"]')!
    button.click()
    await tick()

    const errorEl = shadow.querySelector('[data-testid="export-report-error"]')
    expect(errorEl?.textContent).toContain('Export failed: snapshot changed')
    // Workspace stays mounted and usable after an export failure.
    expect(shadow.querySelector('[data-testid="ledger"]')).not.toBeNull()
    expect(shadow.querySelector('[data-testid="load-error"]')).toBeNull()

    // Trigger live refresh -> displayed traceId moves to trace-v2.
    refreshed = true
    notify?.()
    await tick()
    await tick()

    button.click()
    await tick()

    expect(exportReport).toHaveBeenNthCalledWith(1, 'trace-v1', 'en')
    expect(exportReport).toHaveBeenNthCalledWith(2, 'trace-v2', 'en')
    expect(shadow.querySelector('[data-testid="export-report-error"]')).toBeNull()
    expect(shadow.querySelector('[data-testid="export-report-status"]')?.textContent).toContain(
      'Downloaded estela-report-v2.html',
    )
  })
})
