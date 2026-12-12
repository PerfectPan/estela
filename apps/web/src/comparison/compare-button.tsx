import { createSignal, Show } from 'solid-js'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { connectionLost } from '@/shell/connection.ts'
import { isCatalogId } from '@/shell/router.ts'
import { SessionPicker, type PickerCatalog } from './session-picker.tsx'

export function CompareButton(props: { traceId: string; catalog?: PickerCatalog; disabled?: boolean }) {
  const [first, setFirst] = createSignal<string>()
  return (
    <>
      <button
        type="button"
        class="compare-action"
        aria-haspopup="dialog"
        disabled={props.disabled || !isCatalogId(props.traceId) || connectionLost()}
        onClick={() => setFirst(props.traceId)}
      >
        {c('title')}
      </button>
      <Show when={first()}>
        {id => <SessionPicker ids={[id()]} side="B" catalog={props.catalog} onClose={() => setFirst(undefined)} />}
      </Show>
    </>
  )
}
