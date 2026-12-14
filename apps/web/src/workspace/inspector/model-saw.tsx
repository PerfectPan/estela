import type { Capability } from '@rivus/agent-kit/transcript'
import { reconstruct, slotEventIds, type ContextSlot, type ContextSlotName } from '@rivus/estela-kernel'
import type { JSX } from 'solid-js'
import { createMemo, createSignal, For } from 'solid-js'
import { Btn, Icon } from '@/components/common.tsx'
import { countText, num } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import { rowLine, rowText } from '@/lib/event-text.ts'
import { cx, formatTokens } from '@/lib/format.ts'
import type { LedgerModel } from '../model/ledger-model.ts'
import type { WorkspaceState } from '../model/workspace-state.ts'

// prettier-ignore
const SLOT_FILL: Record<ContextSlotName, string> = {
  system: 'bg-subtle', tools: 'bg-kind-tool', summary: 'bg-kind-reasoning', messages: 'bg-kind-request', currentTurn: 'bg-kind-user',
}
const SLOT_CAP: Partial<Record<ContextSlotName, Capability>> = { system: 'systemPrompt', tools: 'toolSchemas' }
const MAX_ITEMS = 300
const covers = (names: ContextSlotName[]) =>
  names.length === 5
    ? t('inspector.allSlots')
    : names.map(n => t(`inspector.slots.${n}`)).join(t('inspector.listSeparator'))
const recordedBy = (s: ContextSlot) =>
  (s.name === 'system' || s.name === 'tools') && s.status !== 'unavailable' ? s.recordedBy : undefined
const S = {
  badge: 'rounded-full border border-input px-[9px] py-px text-[12px] whitespace-nowrap text-muted-foreground',
  summary:
    'm-0 rounded-md border border-border bg-background p-2.5 text-[12.5px] leading-normal text-muted-foreground [unicode-bidi:isolate]',
  link: 'flex items-center gap-1.5 self-start text-[12.5px] text-link hover:underline',
} as const

const slotClass = (slot: Pick<ContextSlot, 'name' | 'status'>, small = false): string =>
  slot.status === 'unavailable'
    ? small
      ? 'hatched hatched-small'
      : 'hatched'
    : slot.status === 'empty'
      ? 'border border-input'
      : SLOT_FILL[slot.name]

/** Hidden from assistive technology: the text beside the swatch names the slot. */
export function SlotSwatch(props: { slot: Pick<ContextSlot, 'name' | 'status'> }) {
  return (
    <span class={cx('box-border size-[9px] shrink-0 rounded-[2px]', slotClass(props.slot, true))} aria-hidden="true" />
  )
}

function unavailableNote(capabilities: readonly Capability[], slots: readonly ContextSlot[]): string | undefined {
  const unavail = slots.filter(s => s.status === 'unavailable')
  const elsewhere = (s: ContextSlot) => {
    const cap = SLOT_CAP[s.name]
    return cap !== undefined && capabilities.includes(cap)
  }
  const list = (items: readonly ContextSlot[]) => {
    const p = items.map(s => t(`inspector.slotPhrases.${s.name}`))
    return p.length > 1
      ? `${p.slice(0, -1).join(t('inspector.listSeparator'))}${t('inspector.listJoin')}${p.at(-1)}`
      : p[0]!
  }
  const [never, later] = [unavail.filter(s => !elsewhere(s)), unavail.filter(elsewhere)]
  const lines = [
    never.length ? t('inspector.unavailableNote', { slots: list(never) }) : '',
    later.length ? t('inspector.unavailableHereNote', { slots: list(later) }) : '',
  ].filter(Boolean)
  return lines.length ? lines.join(' ') : undefined
}

export function EventIdList(p: {
  title: string
  ids: readonly string[]
  empty: string
  preview?: number
  struck?: boolean
  testId?: string
  listTestId?: string
  countTestId?: string
  showAllLabel: (count: string) => string
  extraExpanded?: () => JSX.Element
  hasExtra?: boolean
  model: LedgerModel
  onSelectEvent: (id: string) => void
}) {
  const [all, setAll] = createSignal(false)
  const preview = () => p.preview ?? 4
  const shown = () => p.ids.slice(0, all() ? MAX_ITEMS : preview())
  const rowTextOf = (id: string) => {
    const e = p.model.byId.get(id)
    if (!e) {
      return id
    }
    if (e.kind !== 'compaction') {
      return rowLine(e)
    }
    const { preTokens: pre, postTokens: post } = e.payload
    return pre !== undefined && post !== undefined
      ? `${t('inspector.titles.compaction')} · ${formatTokens(pre)} → ${formatTokens(post)}`
      : t('inspector.titles.compaction')
  }
  return (
    <div class="flex flex-col gap-2" data-testid={p.testId} data-count={p.testId ? p.ids.length : undefined}>
      <div class="flex items-baseline justify-between">
        <h3 class="section-label m-0 text-muted-foreground">{p.title}</h3>
        <span class="font-mono text-[12px] text-muted-foreground" data-testid={p.countTestId}>
          {countText(p.ids.length, 'inspector.droppedCountOne', 'inspector.droppedCount')}
        </span>
      </div>
      {p.ids.length === 0 ? (
        <p class="m-0 text-[12.5px] text-subtle">{p.empty}</p>
      ) : (
        <>
          <ul class="m-0 flex list-none flex-col p-0" data-testid={p.listTestId}>
            <For each={shown()}>
              {id => (
                <li>
                  <Btn
                    class="flex h-[26px] w-full min-w-0 items-center gap-2.5 text-left"
                    onClick={() => p.onSelectEvent(id)}
                  >
                    <span class="w-[34px] shrink-0 font-mono text-[11px] text-subtle">
                      {p.model.ordinals.get(id) ? `#${p.model.ordinals.get(id)}` : ''}
                    </span>
                    <span
                      class={cx(
                        'min-w-0 truncate text-[12.5px] [unicode-bidi:isolate]',
                        p.struck ? 'text-subtle line-through decoration-hatch-edge' : 'text-foreground',
                      )}
                      dir="auto"
                    >
                      {rowTextOf(id)}
                    </span>
                  </Btn>
                </li>
              )}
            </For>
          </ul>
          {all() && p.ids.length > MAX_ITEMS && (
            <span class="text-[12px] text-subtle">
              {t('inspector.andMore', { count: num(p.ids.length - MAX_ITEMS) })}
            </span>
          )}
          {all() && p.extraExpanded?.()}
          {(p.ids.length > preview() || p.hasExtra) && (
            <Btn class={S.link} onClick={() => setAll(!all())}>
              {all() ? t('inspector.showFewer') : p.showAllLabel(num(p.ids.length))}
              {!all() && <Icon name="arrowRight" size={13} />}
            </Btn>
          )}
        </>
      )}
    </div>
  )
}

export function ModelSaw(props: { state: WorkspaceState; eventId: string }) {
  const trace = () => props.state.session().trace
  const model = () => props.state.model()
  const result = createMemo(() => reconstruct(trace(), props.eventId))
  const avail = () => {
    const r = result()
    return r.completeness === 'unavailable' ? undefined : r
  }
  const slots = () => avail()?.slots ?? []
  const tokens = () => avail()?.tokens ?? []
  const headline = () => tokens().find(g => g.from === 'request.inputTokens') ?? tokens()[0]
  const earlier = () => {
    const f = model().requests.get(props.eventId)
    return f && f.index > 0 ? f.lane.requests[f.index - 1]!.inputTokens : undefined
  }
  const completeness = () => {
    if (result().completeness === 'unavailable') {
      return t('inspector.notReconstructable')
    }
    const n = slots().filter(s => s.status === 'unavailable').length
    return n === 0
      ? t('inspector.complete')
      : n === 1
        ? t('inspector.partialOne')
        : t('inspector.partialMany', { count: n })
  }
  const note = () => unavailableNote(trace().capabilities, slots())
  const summaryText = createMemo(() => {
    const s = slots().find(slot => slot.name === 'summary')
    return s
      ? slotEventIds(s)
          .map(id => model().byId.get(id))
          .map(e => (e ? (rowText(e).text ?? '') : ''))
          .filter(Boolean)
          .join(' ')
      : ''
  })

  return (
    <div class="flex flex-col gap-[18px]" data-testid="model-saw">
      <div class="flex flex-col gap-3">
        <div class="flex items-baseline justify-between gap-3">
          <h3 class="section-label m-0 text-muted-foreground">
            {t(
              model().byId.get(props.eventId)?.kind === 'request'
                ? 'inspector.contextAtRequest'
                : 'inspector.contextAtEvent',
            )}
          </h3>
          <span class={S.badge}>{completeness()}</span>
        </div>
        {headline() ? (
          <div class="font-mono text-[26px] font-medium tracking-[-0.02em]">
            {formatTokens(headline()!.tokens)}{' '}
            <span class="text-[13px] font-normal tracking-normal text-subtle">
              {t('inspector.tokens')}
              {earlier() ? ` · ${t('inspector.wasEarlier', { value: formatTokens(earlier()!) })}` : ''}
            </span>
          </div>
        ) : (
          <p class="m-0 text-[13px] text-subtle">{t('inspector.noTokens')}</p>
        )}
        <div class="flex gap-0.5" aria-hidden="true">
          <For each={slots()}>{slot => <div class={cx('box-border h-3 flex-1 rounded-[3px]', slotClass(slot))} />}</For>
        </div>
        <ul class="m-0 flex list-none flex-col p-0">
          <For each={slots()}>
            {slot => {
              const [count, srcId] = [slotEventIds(slot).length, recordedBy(slot)]
              const ord = () => (srcId ? model().ordinals.get(srcId) : undefined)
              return (
                <li
                  class="flex h-[27px] items-center justify-between border-b border-border"
                  data-slot={slot.name}
                  data-status={slot.status}
                >
                  <span class="flex items-center gap-[9px] text-[13px] text-foreground">
                    <SlotSwatch slot={slot} />
                    {t(`inspector.slots.${slot.name}`)}
                  </span>
                  <span class="flex items-baseline gap-2.5">
                    {srcId && (
                      <Btn
                        class="text-[12px] text-link hover:underline"
                        data-testid="slot-source"
                        onClick={() => props.state.reveal(srcId)}
                      >
                        {ord() ? t('inspector.slotRecordedAt', { ordinal: ord()! }) : t('inspector.slotRecorded')}
                      </Btn>
                    )}
                    <span
                      class={cx(
                        'font-mono text-[12px]',
                        slot.status === 'present' ? 'text-muted-foreground' : 'text-subtle',
                      )}
                    >
                      {slot.status === 'unavailable'
                        ? t('inspector.slotUnavailable')
                        : slot.status === 'empty'
                          ? t('inspector.slotEmpty')
                          : count > 0
                            ? countText(count, 'inspector.slotEventsOne', 'inspector.slotEvents')
                            : ''}
                    </span>
                  </span>
                </li>
              )
            }}
          </For>
        </ul>
        {tokens().length > 0 && (
          <div class="flex flex-col gap-1.5" data-testid="recorded-counts">
            <span class="text-[12px] text-subtle">{t('inspector.recordedCounts')}</span>
            <For each={tokens()}>
              {g => (
                <div
                  class="flex items-baseline gap-2.5 text-[12.5px]"
                  data-from={g.from}
                  data-tokens={g.tokens}
                  data-slots={g.slots.join(' ')}
                >
                  <span class="w-[52px] shrink-0 font-mono text-foreground">{formatTokens(g.tokens)}</span>
                  <span class="text-muted-foreground">
                    {t(g.from === 'request.inputTokens' ? 'inspector.fromInput' : 'inspector.fromPost')} ·{' '}
                    {covers(g.slots)}
                  </span>
                </div>
              )}
            </For>
          </div>
        )}
        {note() && <p class="m-0 text-[12px] leading-normal text-subtle">{note()}</p>}
        {model().requests.has(props.eventId) && (
          <Btn class={S.link} data-testid="open-compare" onClick={() => props.state.setTab('compare')}>
            {t('compare.open')}
            <Icon name="arrowRight" size={13} />
          </Btn>
        )}
      </div>
      <EventIdList
        title={t('inspector.dropped')}
        ids={avail()?.removedIds ?? []}
        empty={t('inspector.noneDropped')}
        preview={3}
        struck
        listTestId="dropped"
        countTestId="dropped-count"
        showAllLabel={c => t('inspector.showAll', { count: c })}
        hasExtra={Boolean(summaryText())}
        extraExpanded={() =>
          summaryText() && (
            <p class={S.summary} dir="auto">
              {summaryText()}
            </p>
          )
        }
        model={model()}
        onSelectEvent={props.state.reveal}
      />
    </div>
  )
}
