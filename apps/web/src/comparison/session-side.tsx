import type { SessionComparison } from '@rivus/estela-kernel'
import type { ComparisonLoad } from './loads.ts'
import { For, Match, Show, Switch } from 'solid-js'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { locale, translate as t } from '@/i18n/locale.ts'
import { formatNumber, formatStart } from '@/lib/format.ts'
import { escapeBidi } from '@/lib/preview.ts'
import { connectionLost } from '@/shell/connection.ts'
import { LoadingPanel } from '@/workspace/load-screen.tsx'

type Info = SessionComparison['a']

function capability(key: Info['capabilities'][number]) {
  return c(key === 'requests' ? 'requestsCapability' : key === 'subagents' ? 'subagentsCapability' : key)
}

export function SessionSide(props: {
  side: 'A' | 'B'
  load: ComparisonLoad
  info: Info | undefined
  onChange: () => void
}) {
  const loading = () => {
    const state = props.load.state()
    return state?.status === 'loading' ? state : undefined
  }
  const failure = () => {
    const state = props.load.state()
    if (state?.status !== 'error') {
      return
    }
    const { lost, noLog, reason } = state.failure
    if (lost) {
      return t('common.connectionLost')
    }
    if (noLog) {
      return t('workspace.noLog')
    }
    return reason.includes('unknown trace id:') ? c('missing') : escapeBidi(reason)
  }
  const id = () => props.load.traceId
  const title = () => escapeBidi(props.load.session()?.trace.session.title || t('common.dash'))
  return (
    <section class="session-side" aria-label={props.side}>
      <div class="side-heading">
        <strong class="side-letter">{props.side}</strong>
        <Show
          when={props.load.session()}
          fallback={<span class="font-mono text-muted-foreground">{id().slice(0, 8)}</span>}
        >
          {session => (
            <span class="min-w-0 truncate">
              <bdi dir="auto">{escapeBidi(session().trace.agent)}</bdi>
              <Show when={session().trace.agentVersion}>
                {version => (
                  <>
                    {' '}
                    <bdi dir="auto">{escapeBidi(version())}</bdi>
                  </>
                )}
              </Show>
              <Show when={props.info?.startedAt}>
                {ts => <span class="text-muted-foreground"> · {formatStart(ts(), locale())}</span>}
              </Show>
            </span>
          )}
        </Show>
        <div class="ml-auto flex shrink-0 items-center gap-2">
          <Show when={props.load.session()}>
            <a class="compare-action" href={`#/s/${id()}`}>
              {c('open', { side: props.side })}
            </a>
          </Show>
          <button
            type="button"
            class="compare-action"
            disabled={connectionLost()}
            aria-haspopup="dialog"
            onClick={props.onChange}
          >
            {c('change', { side: props.side })}
          </button>
        </div>
      </div>
      <Switch fallback={<p role="status">{c('queued')}</p>}>
        <Match when={loading()}>
          {progress => <LoadingPanel bytesRead={progress().bytesRead} totalBytes={progress().totalBytes} />}
        </Match>
        <Match when={failure()}>
          {reason => (
            <div role="alert">
              <h2>{t('workspace.couldNotOpen')}</h2>
              <p>
                <bdi dir="auto">{reason()}</bdi>
              </p>
              <Show when={!connectionLost()}>
                <button type="button" class="compare-action" onClick={() => props.load.retry()}>
                  {t('workspace.retry')}
                </button>
              </Show>
            </div>
          )}
        </Match>
        <Match when={props.load.session()}>
          {session => (
            <>
              <h2 class="truncate" title={title()}>
                <bdi dir="auto">{title()}</bdi>
              </h2>
              <div class="side-location font-mono text-[12px] text-muted-foreground">
                <bdi class="truncate" dir="auto" title={escapeBidi(session().trace.session.cwd || '')}>
                  {escapeBidi(session().trace.session.cwd || t('common.dash'))}
                </bdi>
                <span title={id()}>{id().slice(0, 8)}</span>
              </div>
              <Show when={props.info}>
                {info => (
                  <div class="side-info">
                    <div>
                      <span>{c('models')}</span>{' '}
                      <For each={info().models} fallback={t('common.dash')}>
                        {(model, index) => (
                          <>
                            {index() > 0 ? t('inspector.listSeparator') : ''}
                            <bdi dir="auto">{escapeBidi(model)}</bdi>
                          </>
                        )}
                      </For>
                    </div>
                    <Show when={info().unique.length}>
                      <div>
                        <span>{c('unique', { side: props.side })}</span>{' '}
                        {info().unique.map(capability).join(t('inspector.listSeparator'))}
                      </div>
                    </Show>
                    <Show when={info().aggregates}>
                      <div>{c('aggregates', { count: formatNumber(info().aggregates, locale()) })}</div>
                    </Show>
                    <Show when={info().unpairedResults}>
                      <div>{c('unpaired', { count: formatNumber(info().unpairedResults, locale()) })}</div>
                    </Show>
                    <Show when={info().skipped}>
                      <div>{c('skipped', { count: formatNumber(info().skipped, locale()) })}</div>
                    </Show>
                  </div>
                )}
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </section>
  )
}
