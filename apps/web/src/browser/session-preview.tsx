import type { AgentListEntry, SessionContentHit, SessionListRow } from '@rivus/estela-rpc'
import { Show } from 'solid-js'
import { ContentMatch } from './content-match.tsx'
import { locale, translate as t } from '@/i18n/locale.ts'
import {
  formatDuration,
  formatInOut,
  formatNumber,
  formatOptional,
  formatTokensPerSecond,
  formatWhen,
} from '@/lib/format.ts'
import { ContextShape } from '@/browser/context-shape.tsx'
import { AgentMark } from '@/components/agent-mark.tsx'
import { Metric } from '@/components/metric.tsx'
import { UnknownFormatHint } from '@/components/unknown-format-hint.tsx'
import { costBasisText, listCostText } from '@/lib/cost-text.ts'

const dash = () => t('common.dash')

export function SessionPreview(props: {
  row: SessionListRow
  agents: AgentListEntry[]
  pricesVersion?: string
  now: number
  hit?: SessionContentHit
  onOpen: (traceId: string) => void
}) {
  const num = (value: number | undefined) => formatOptional(value, v => formatNumber(v, locale()), dash())
  const agentName = () => props.agents.find(agent => agent.id === props.row.agent)?.displayName ?? props.row.agent
  const when = () => (props.row.lastActiveAt ? formatWhen(props.row.lastActiveAt, locale(), props.now) : '')
  const pair = (left: string, right: string) => (left === dash() && right === dash() ? dash() : `${left} · ${right}`)
  const inOut = () => formatInOut(props.row.inputTokens, props.row.outputTokens, dash())
  const speed = () => {
    const rate = props.row.tokensPerSecond
    return rate != null && Number.isFinite(rate) && rate >= 0 ? formatTokensPerSecond(rate, locale()) : undefined
  }
  const shape = () => props.row.shape ?? []

  return (
    <>
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <AgentMark id={props.row.agent} />
          <span class="text-[12.5px] text-muted-foreground">{[agentName(), when()].filter(Boolean).join(' · ')}</span>
        </div>
        <h2 class="m-0 text-[19px] font-semibold leading-[1.3] tracking-[-0.01em] [overflow-wrap:anywhere]">
          {props.row.title || (props.row.error ? t('common.couldNotRead') : dash())}
        </h2>
        <Show when={props.row.cwd}>
          {cwd => <span class="font-mono text-[12px] text-subtle [overflow-wrap:anywhere]">{cwd()}</span>}
        </Show>
      </div>
      <Show when={props.row.error}>
        {error => (
          <div
            class="flex flex-col gap-1.5 rounded-lg border border-border bg-background p-3 text-[12.5px]"
            data-testid="read-error"
          >
            <span class="font-semibold text-foreground">{t('common.couldNotRead')}</span>
            <Show when={error().file}>
              {file => (
                <span class="font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">
                  {file()}
                  {error().line !== undefined ? ` · ${t('common.line', { line: error().line! })}` : ''}
                </span>
              )}
            </Show>
            <span class="text-muted-foreground [overflow-wrap:anywhere]">{error().reason}</span>
            <UnknownFormatHint reason={error().reason} />
          </div>
        )}
      </Show>
      <div class="flex flex-col gap-2">
        <span class="section-label text-muted-foreground">{t('browser.shape')}</span>
        <Show
          when={shape().length > 0}
          fallback={
            <p class="m-0 flex h-[46px] items-center text-[12px] text-subtle">
              {props.row.pending ? t('browser.shapePending') : props.row.error ? dash() : t('browser.shapeMissing')}
            </p>
          }
        >
          <ContextShape values={shape()} label={t('browser.shape')} />
        </Show>
      </div>
      <div class="grid grid-cols-2 gap-x-3 gap-y-4">
        <Metric
          value={formatOptional(props.row.durationMs, v => formatDuration(v, locale()), dash())}
          label={t('browser.durationLabel')}
        />
        <Metric value={num(props.row.requests)} label={t('browser.requestsLabel')} />
        <Metric value={inOut()} label={t('browser.tokensInOut')} />
        <Show when={speed()}>
          {rate => <Metric value={rate()} label={t('speed.label')} title={t('speed.basis')} testId="list-speed" />}
        </Show>
        <Metric
          value={pair(num(props.row.compactions), num(props.row.subagents))}
          label={t('browser.compactionsSubagents')}
        />
        <Metric
          value={listCostText(props.row)}
          label={t('cost.label')}
          muted={props.row.unpricedRequests !== undefined && !!props.row.requests && props.row.costUsd === undefined}
          title={props.pricesVersion === undefined ? undefined : costBasisText(props.pricesVersion)}
          testId="list-cost"
        />
      </div>
      <Show when={props.hit}>
        {hit => (
          <div class="flex flex-col gap-2" data-testid="content-match">
            <span class="section-label text-muted-foreground">
              {t(
                hit().kind === 'assistant'
                  ? 'inspector.titles.reply'
                  : hit().kind === 'reasoning'
                    ? 'inspector.titles.reasoning'
                    : 'browser.toolResult',
              )}
            </span>
            <p class="m-0 whitespace-pre-wrap text-[13.5px] leading-[1.55] text-foreground [overflow-wrap:anywhere]">
              <ContentMatch hit={hit()} />
            </p>
          </div>
        )}
      </Show>
      <Show when={!props.hit && props.row.firstPrompt}>
        {prompt => (
          <div class="flex min-h-0 flex-col gap-2">
            <span class="section-label text-muted-foreground">{t('browser.firstPrompt')}</span>
            <p class="m-0 line-clamp-[9] whitespace-pre-line text-[13.5px] leading-[1.55] text-foreground [overflow-wrap:anywhere]">
              {prompt()}
            </p>
          </div>
        )}
      </Show>
      <button
        type="button"
        disabled={props.row.error !== undefined}
        class="flex h-10 shrink-0 items-center justify-center gap-2 rounded-[9px] bg-foreground text-[14px] font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        onClick={() => props.onOpen(props.row.traceId)}
      >
        {t(props.hit ? 'browser.openMatch' : 'common.openSession')}
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12 H19 M13 6 L19 12 L13 18" />
        </svg>
      </button>
    </>
  )
}
