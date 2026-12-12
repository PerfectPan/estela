import { Show, createMemo } from 'solid-js'
import { escapeBidi } from '@/lib/preview.ts'

/** Why: one mark per text keeps even a single-letter search in a large output bounded. */
export function HighlightedText(props: { text: string; pattern?: RegExp; fieldStart?: number }) {
  const match = createMemo(() => {
    const start = props.fieldStart ?? 0
    const found = props.pattern?.exec(props.text.slice(start))
    return found && { index: start + found.index, text: found[0] }
  })
  return (
    <Show when={match()} fallback={escapeBidi(props.text)}>
      {found => (
        <>
          {escapeBidi(props.text.slice(0, found().index))}
          <mark class="rounded-sm bg-foreground text-background">{escapeBidi(found().text)}</mark>
          {escapeBidi(props.text.slice(found().index + found().text.length))}
        </>
      )}
    </Show>
  )
}
