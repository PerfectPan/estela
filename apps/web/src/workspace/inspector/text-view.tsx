import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js'
import { locale, translate as t } from '@/i18n/locale.ts'
import { cx } from '@/lib/cva'
import { formatBytes } from '@/lib/format.ts'
import { escapeBidi } from '@/lib/preview.ts'
import type { EventMatch } from '../model/event-search.ts'
import { HighlightedText } from '../highlighted-text.tsx'
import { estimateBytes, textChunks } from './text-chunks.ts'

const PRE = 'm-0 font-mono text-[11.5px] leading-[1.6] break-words whitespace-pre-wrap [unicode-bidi:isolate]'

/**
 * Inspector text: session content as recorded, with bidi controls shown as escapes. Past
 * `TEXT_CAP` characters it stops with a "Show all (N MB)" control; the rest is appended
 * one block per frame, and blocks off screen skip layout (`content-visibility: auto`).
 */
export function TextView(props: { text: string; muted?: boolean; match?: EventMatch }) {
  const chunks = createMemo(() => textChunks(props.text))
  // Why: start at the matched field so a flag like "isError" cannot steal the mark from the output.
  const fieldStart = createMemo(() => {
    if (!props.match) {
      return 0
    }
    return props.muted ? -1 : chunks().head.indexOf(props.match.text)
  })
  // The panel may show only arguments (no tool name), escape JSON, or stop before the matching field.
  const excerpt = () => (fieldStart() < 0 ? props.match : undefined)
  const [shown, setShown] = createSignal(0)
  const [expanding, setExpanding] = createSignal(false)
  let frame = 0
  createEffect(
    on(
      () => props.text,
      () => {
        cancelAnimationFrame(frame)
        setShown(0)
        setExpanding(false)
      },
    ),
  )
  onCleanup(() => cancelAnimationFrame(frame))

  function expand(): void {
    setExpanding(true)
    const step = () => {
      setShown(count => count + 1)
      if (shown() < chunks().rest.length) {
        frame = requestAnimationFrame(step)
      } else {
        setExpanding(false)
      }
    }
    frame = requestAnimationFrame(step)
  }

  const size = createMemo(() =>
    chunks().rest.length > 0 ? `≈${formatBytes(estimateBytes(props.text), locale())}` : '',
  )
  return (
    <div class="flex flex-col" data-testid="inspector-body" dir="auto">
      <Show when={excerpt()}>
        {hit => (
          <pre class={cx(PRE, 'mb-3 text-muted-foreground')}>
            <HighlightedText text={hit().text} pattern={hit().pattern} />
          </pre>
        )}
      </Show>
      <pre class={cx(PRE, props.muted ? 'text-subtle' : 'text-foreground')}>
        <HighlightedText
          text={chunks().head}
          pattern={excerpt() ? undefined : props.match?.pattern}
          fieldStart={fieldStart()}
        />
      </pre>
      <For each={chunks().rest.slice(0, shown())}>
        {block => (
          <pre class={cx(PRE, 'text-foreground [contain-intrinsic-size:auto_2000px] [content-visibility:auto]')}>
            {escapeBidi(block)}
          </pre>
        )}
      </For>
      <Show when={chunks().rest.length > 0 && shown() === 0 && !expanding()}>
        <button
          type="button"
          class="mt-3 self-start rounded-md border border-input px-2.5 py-1 text-[12px] text-link hover:bg-accent"
          data-testid="show-all-text"
          onClick={expand}
        >
          {t('inspector.showAllText', { size: size() })}
        </button>
      </Show>
    </div>
  )
}
