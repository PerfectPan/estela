import type { AgentListEntry, SessionContentHit, SessionListRow } from '@rivus/estela-rpc'
import { Show } from 'solid-js'
import { SessionPreview } from '@/browser/session-preview.tsx'
import { CompareButton } from '@/comparison/compare-button.tsx'
import type { PickerCatalog } from '@/comparison/session-picker.tsx'

/** Right pane (340 px): the selected row's shape, headline numbers, first prompt or search hit, and open button. */
export function PreviewPane(props: {
  row?: SessionListRow
  agents: AgentListEntry[]
  /** The price snapshot the rows' costs are priced at. */
  pricesVersion?: string
  now: number
  hit?: SessionContentHit
  onOpen: (traceId: string) => void
  catalog: PickerCatalog
}) {
  return (
    <aside class="flex w-[340px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-border bg-secondary p-[22px]">
      <Show when={props.row}>
        {row => (
          <>
            <SessionPreview
              row={row()}
              hit={props.hit}
              agents={props.agents}
              pricesVersion={props.pricesVersion}
              now={props.now}
              onOpen={props.onOpen}
            />
            <CompareButton traceId={row().traceId} catalog={props.catalog} disabled={!!row().error} />
          </>
        )}
      </Show>
    </aside>
  )
}
