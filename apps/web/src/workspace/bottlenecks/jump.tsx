import type { TraceEvent } from '@rivus/estela-schema'
import type { JSX } from 'solid-js'
import type { WorkspaceState } from '../model/workspace-state.ts'
import { translate as t } from '@/i18n/locale.ts'
import { cx } from '@/lib/cva'
import { hasLedgerRow } from '../model/ledger-model.ts'

export function Jump(props: {
  state: WorkspaceState
  event: TraceEvent
  title: string
  class?: string
  children: JSX.Element
}) {
  const available = () => hasLedgerRow(props.state.model(), props.event)
  return (
    <button
      type="button"
      class={cx(
        'rounded-sm enabled:cursor-pointer enabled:underline enabled:decoration-dotted enabled:underline-offset-4 enabled:hover:text-link enabled:hover:decoration-solid focus-visible:outline-2 focus-visible:outline-link',
        props.class,
      )}
      title={available() ? props.title : t('bottlenecks.noTarget')}
      disabled={!available()}
      onClick={() => props.state.revealEvent(props.event)}
    >
      {props.children}
    </button>
  )
}
