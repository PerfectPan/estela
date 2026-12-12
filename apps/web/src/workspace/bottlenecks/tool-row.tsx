import type { ToolBreakdown } from '@rivus/estela-kernel'
import type { WorkspaceState } from '../model/workspace-state.ts'
import { Show } from 'solid-js'
import { WarningIcon } from '@/components/icons.tsx'
import { locale, translate as t } from '@/i18n/locale.ts'
import {
  formatByteCount,
  formatBytes,
  formatFailureRate,
  formatInterval,
  formatNumber,
  formatOptional,
} from '@/lib/format.ts'
import { escapeBidi } from '@/lib/preview.ts'
import { Jump } from './jump.tsx'

export function ToolRow(props: {
  name: string | undefined
  tool: ToolBreakdown
  fraction: number
  state: WorkspaceState
}) {
  const name = () => (props.name === undefined ? t('bottlenecks.unnamed') : escapeBidi(props.name))
  const dash = () => t('common.dash')
  const number = (value: number) => formatNumber(value, locale())
  const interval = (ms: number) => formatInterval(ms, locale())
  const failed = () => {
    const { failures, failureRate } = props.tool
    if (failures === undefined || failureRate === undefined) {
      return dash()
    }
    return `${number(failures)} (${formatFailureRate(failureRate, locale())})`
  }
  const coverage = () => {
    const output = props.tool.output
    if (output) {
      return t('bottlenecks.outputCoverage', {
        value: formatByteCount(output.bytes, locale()),
        count: number(output.count),
        total: number(props.tool.paired),
      })
    }
  }
  return (
    <tr class="group font-mono text-[11.5px] hover:bg-accent [&>td]:border-t [&>td]:border-border [&>td]:px-2">
      <th
        scope="row"
        class="sticky left-0 z-[1] min-w-[120px] border-t border-border bg-secondary pr-2 text-left font-medium group-hover:bg-accent"
      >
        <Jump
          state={props.state}
          event={props.tool.first}
          title={t('bottlenecks.first', { name: name() })}
          class="block h-[33px] w-full max-w-[200px] truncate text-left"
        >
          <bdi dir="auto">{name()}</bdi>
        </Jump>
        <span class="absolute bottom-0 left-0 h-0.5 bg-kind-tool" style={{ width: `${props.fraction * 100}%` }} />
      </th>
      <td>{number(props.tool.calls)}</td>
      <td>{number(props.tool.paired)}</td>
      <td>
        <Show when={props.tool.firstFailure} fallback={failed()}>
          {event => (
            <Jump
              state={props.state}
              event={event()}
              title={t('bottlenecks.failure', { name: name() })}
              class="inline-flex items-center gap-1 text-destructive"
            >
              <WarningIcon size={13} />
              {failed()}
            </Jump>
          )}
        </Show>
      </td>
      <td>{formatOptional(props.tool.timing?.count, number, dash())}</td>
      <td>{formatOptional(props.tool.timing?.totalMs, interval, dash())}</td>
      <td>{formatOptional(props.tool.timing?.averageMs, interval, dash())}</td>
      <td>
        <Show when={props.tool.timing} fallback={dash()}>
          {timing => (
            <Jump state={props.state} event={timing().slowest} title={t('bottlenecks.slow', { name: name() })}>
              {interval(timing().maxMs)}
            </Jump>
          )}
        </Show>
      </td>
      <td title={coverage()}>
        <Show when={props.tool.output} fallback={dash()}>
          {output => (
            <>
              {formatBytes(output().bytes, locale())}
              {output().shortened ? '*' : ''}
              <Show when={output().count < props.tool.paired}>
                <span class="ml-1 text-muted-foreground">
                  ({number(output().count)}/{number(props.tool.paired)})
                </span>
              </Show>
            </>
          )}
        </Show>
      </td>
      <td>
        <Show when={props.tool.output} fallback={dash()}>
          {output => (
            <Jump
              state={props.state}
              event={output().largest}
              title={t('bottlenecks.large', { name: name(), size: formatByteCount(output().largestBytes, locale()) })}
            >
              {formatBytes(output().largestBytes, locale())}
              {output().shortened ? '*' : ''}
            </Jump>
          )}
        </Show>
      </td>
    </tr>
  )
}
