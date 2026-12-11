import type { TurnGroup } from '@/workspace/model/ledger-model.ts'
import { Show } from 'solid-js'
import { EyeIcon } from '@/components/icons.tsx'
import { CollapseChevron } from './collapse-chevron.tsx'
import { locale, plural, translate as t } from '@/i18n/locale.ts'
import { costBasisText, costShort } from '@/lib/cost-text.ts'
import { formatDuration, formatNumber, formatTokensPerSecond } from '@/lib/format.ts'
import { previewText } from '@/lib/preview.ts'
import type { RowContext } from './row-frame.tsx'

/** 40 px turn header: chevron, "Turn N", the prompt, the hidden badge, requests and duration. */
export function TurnHeader(props: {
  group: TurnGroup
  number?: number
  collapsed: boolean
  ctx: RowContext
  onToggle: () => void
}) {
  const prompt = () => {
    const id = props.group.turn.promptEventId
    const event = id ? props.ctx.model.byId.get(id) : undefined
    const text = event?.kind === 'user' ? event.payload.text : undefined
    return text?.trim() ? `“${previewText(text)}”` : ''
  }
  const cost = () => props.ctx.turnCosts.get(props.group.id)
  const totals = () => {
    const turn = props.group.turn.totals
    return [
      plural(turn.requests, 'ledger.requestCountOne', 'ledger.requestCount', formatNumber(turn.requests, locale())),
      turn.durationMs !== undefined ? formatDuration(turn.durationMs, locale()) : '',
      turn.tokensPerSecond !== undefined ? formatTokensPerSecond(turn.tokensPerSecond, locale()) : '',
      cost() ? costShort(cost()!) : '',
    ]
      .filter(Boolean)
      .join(' · ')
  }
  // The hover names what the cost and the speed are computed over; neither shows when the turn has none.
  const title = () =>
    [
      cost()?.requests ? costBasisText(props.ctx.cost.version) : '',
      props.group.turn.totals.tokensPerSecond !== undefined ? t('speed.basis') : '',
    ]
      .filter(Boolean)
      .join('\n')
  return (
    <div class="flex h-full items-center gap-2.5 border-b border-border bg-secondary pr-4 pl-[18px]">
      <CollapseChevron collapsed={props.collapsed} onToggle={props.onToggle} />
      <span class="min-w-[52px] shrink-0 text-[12.5px] font-semibold whitespace-nowrap text-foreground">
        {props.number === undefined ? t('ledger.beforePrompt') : t('ledger.turn', { index: props.number })}
      </span>
      <span class="min-w-0 flex-1 truncate text-[13px] text-muted-foreground [unicode-bidi:isolate]" dir="auto">
        {prompt()}
      </span>
      <Show when={props.group.hidden > 0}>
        <span class="flex shrink-0 items-center gap-1.5 rounded-full border border-input px-[9px] py-0.5 text-[11.5px] text-muted-foreground">
          <EyeIcon size={12} class="text-subtle" />
          {t('ledger.hiddenBadge')}
        </span>
      </Show>
      <span class="shrink-0 font-mono text-[11.5px] text-subtle" title={title() || undefined} data-testid="turn-totals">
        {totals()}
      </span>
    </div>
  )
}
