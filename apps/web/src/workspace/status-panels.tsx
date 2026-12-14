import type { ReportTrace } from '@rivus/estela-core'
import { Btn, agentName, ConnectionLost, UnknownFormatHint } from '@/components/common.tsx'
import { bytes, num } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import type { LoadFailure } from './model/load-session.ts'

const S = {
  bar: 'h-1.5 overflow-hidden rounded-full bg-muted shadow-[inset_0_0_0_1px_var(--border)]',
  banner:
    'flex shrink-0 flex-col gap-0.5 border-b border-border bg-secondary px-5 py-1.5 text-[12px] text-muted-foreground',
  err: 'flex flex-1 flex-col items-start gap-4 px-6 py-10',
  box: 'm-0 grid max-w-3xl grid-cols-[max-content_1fr] gap-x-5 gap-y-1.5 rounded-lg border border-border bg-secondary px-4 py-3 text-[13px]',
  retry: 'rounded-md border border-input px-2.5 py-1 text-[12.5px] text-foreground hover:bg-accent',
} as const

export function LoadingPanel(props: { bytesRead: number; totalBytes: number }) {
  const det = () => props.totalBytes > 0
  const ratio = () => (det() ? Math.min(1, props.bytesRead / props.totalBytes) : 0)
  const label = () =>
    !det()
      ? t('common.loading')
      : props.bytesRead >= props.totalBytes
        ? t('workspace.preparing')
        : t('workspace.bytesOf', {
            read: bytes(props.bytesRead),
            total: bytes(props.totalBytes),
          })
  return (
    <div class="grid flex-1 place-items-center px-6" data-testid="loading">
      <div class="flex w-[360px] max-w-full flex-col gap-3">
        <span class="text-[15px] font-semibold text-foreground">{t('workspace.opening')}</span>
        <div
          class={S.bar}
          role="progressbar"
          aria-label={t('workspace.opening')}
          aria-valuemin={det() ? 0 : undefined}
          aria-valuemax={det() ? 100 : undefined}
          aria-valuenow={det() ? Math.round(ratio() * 100) : undefined}
        >
          {det() ? (
            <div
              class="h-full rounded-full bg-kind-request transition-[width] duration-150"
              style={{ width: `${ratio() * 100}%` }}
            />
          ) : (
            <div class="loading-indeterminate h-full w-2/5 rounded-full bg-kind-request" />
          )}
        </div>
        <span class="font-mono text-[12px] text-muted-foreground">{label()}</span>
      </div>
    </div>
  )
}

export function ReportBanner(props: { report: ReportTrace }) {
  const trunc = () =>
    t('report.truncated', {
      included: num(props.report.events.length),
      total: num(props.report.total),
    })
  return (
    <div class={S.banner} role="note" data-testid="report-banner">
      <span>{t('report.banner')}</span>
      {props.report.truncated && <span data-testid="report-truncated">{trunc()}</span>}
    </div>
  )
}

export function ErrorPanel(props: { failure: LoadFailure; onRetry: () => void; embedded?: boolean }) {
  return (
    <>
      {(() => {
        const f = props.failure
        if (f.kind === 'no-log') {
          return (
            <div class="grid flex-1 place-items-center px-6" data-testid="no-log">
              <p class="m-0 text-[13px] text-muted-foreground">{t('workspace.noLog')}</p>
            </div>
          )
        }
        return (
          <div class={S.err} data-testid="load-error">
            <h1 class="m-0 text-[22px] font-semibold">{t('workspace.couldNotOpen')}</h1>
            {f.kind === 'lost' ? (
              props.embedded ? (
                <div class="flex flex-col items-start gap-3 text-[13px]" role="alert">
                  <span class="text-foreground">{t('common.connectionLost')}</span>
                  <Btn class={S.retry} onClick={() => props.onRetry()}>
                    {t('workspace.retry')}
                  </Btn>
                </div>
              ) : (
                <ConnectionLost />
              )
            ) : (
              <>
                <dl class={S.box}>
                  {f.kind === 'parse' && (
                    <>
                      <dt class="text-subtle">{t('workspace.errorAgent')}</dt>
                      <dd class="m-0 text-foreground">{agentName(f.agent)}</dd>
                      <dt class="text-subtle">{t('workspace.errorFile')}</dt>
                      <dd class="m-0 font-mono text-[12px] break-all text-foreground">{f.file}</dd>
                      <dt class="text-subtle">{t('workspace.errorLine')}</dt>
                      <dd class="m-0 font-mono text-[12px] text-foreground">{f.line}</dd>
                    </>
                  )}
                  <dt class="text-subtle">{t('workspace.errorReason')}</dt>
                  <dd class="m-0 break-words whitespace-pre-wrap text-muted-foreground">{f.reason}</dd>
                </dl>
                <UnknownFormatHint reason={f.reason} />
                <div class="flex items-center gap-4 text-[13px]">
                  {!props.embedded && (
                    <a href="#/" class="text-link hover:underline">
                      {t('workspace.back')}
                    </a>
                  )}
                  <Btn class="text-muted-foreground hover:text-foreground" onClick={() => props.onRetry()}>
                    {t('workspace.retry')}
                  </Btn>
                </div>
              </>
            )}
          </div>
        )
      })()}
    </>
  )
}
