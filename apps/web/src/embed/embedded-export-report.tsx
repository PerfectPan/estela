import type { ReportLocale } from '@rivus/estela-core'
import type { WorkspaceReportResult } from './source.ts'
import { Match, Switch, createSignal, onCleanup } from 'solid-js'
import { ExportIcon } from '@/components/icons.tsx'
import { locale, translate as t } from '@/i18n/locale.ts'
import { messageOf } from '@/lib/error-message.ts'
import { formatNumber } from '@/lib/format.ts'

type ExportStatus =
  | { kind: 'idle' }
  | { kind: 'exporting' }
  | { kind: 'done'; result: WorkspaceReportResult }
  | { kind: 'error'; reason: string }

/** Compact Export report trigger and inline status for the embedded header. */
export function EmbeddedExportReport(props: {
  traceId: () => string
  onExport: (traceId: string, locale: ReportLocale) => Promise<WorkspaceReportResult>
}) {
  const [status, setStatus] = createSignal<ExportStatus>({ kind: 'idle' })
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  async function trigger(): Promise<void> {
    if (status().kind === 'exporting') {
      return
    }
    setStatus({ kind: 'exporting' })
    try {
      const result = await props.onExport(props.traceId(), locale())
      if (!disposed) {
        setStatus({ kind: 'done', result })
      }
    } catch (error) {
      if (!disposed) {
        setStatus({ kind: 'error', reason: messageOf(error) })
      }
    }
  }

  const done = () => {
    const current = status()
    return current.kind === 'done' ? current.result : undefined
  }
  const failed = () => {
    const current = status()
    return current.kind === 'error' ? current.reason : undefined
  }
  const doneTitle = (result: WorkspaceReportResult): string => {
    const downloaded = t('report.downloaded', { filename: result.filename })
    if (!result.truncated) {
      return downloaded
    }
    const detail = t('report.writtenDetail', {
      included: formatNumber(result.events, locale()),
      total: formatNumber(result.total, locale()),
    })
    return `${downloaded} — ${detail}`
  }

  return (
    <div class="flex min-w-0 shrink-0 items-center gap-2">
      <Switch>
        <Match when={done()}>
          {result => (
            <span
              role="status"
              data-testid="export-report-status"
              title={doneTitle(result())}
              class="max-w-60 truncate text-[12px] text-muted-foreground"
            >
              {t('report.downloaded', { filename: result().filename })}
            </span>
          )}
        </Match>
        <Match when={failed()}>
          {reason => (
            <span
              role="alert"
              data-testid="export-report-error"
              title={t('report.exportFailed', { reason: reason() })}
              class="max-w-60 truncate text-[12px] text-destructive"
            >
              {t('report.exportFailed', { reason: reason() })}
            </span>
          )}
        </Match>
      </Switch>
      <button
        type="button"
        class="flex h-[26px] shrink-0 items-center gap-1.5 rounded-[var(--radius)] border border-input bg-background px-2.5 text-[12px] whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-60"
        data-testid="export-report"
        disabled={status().kind === 'exporting'}
        onClick={() => void trigger()}
      >
        <ExportIcon size={13} />
        <span>{status().kind === 'exporting' ? t('report.exporting') : t('report.export')}</span>
      </button>
    </div>
  )
}
