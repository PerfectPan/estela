import {
  diffContext,
  type ContextDiffResult,
  type SlotDiff,
  type SystemDiff,
  type ToolsDiff,
} from '@rivus/estela-kernel'
import { createMemo, For, Show } from 'solid-js'
import { dash, num } from '@/i18n/locale-format.ts'
import { translate as t } from '@/i18n/locale.ts'
import { cx, formatTokens } from '@/lib/format.ts'
import { compareChoices, compareTarget, type WorkspaceState } from '../model/workspace-state.ts'
import { Btn } from '@/components/common.tsx'
import { EventIdList, SlotSwatch } from './model-saw.tsx'

const chip = (on: boolean) =>
  cx(
    'rounded-[7px] border px-2.5 py-1 text-[12.5px] whitespace-nowrap',
    on ? 'border-input bg-muted text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
  )
const tok = (v: number | undefined) => (v === undefined ? dash() : formatTokens(v))
const signed = (d: number) => (d === 0 ? '±0' : `${d > 0 ? '+' : '−'}${formatTokens(Math.abs(d))}`)
const S = {
  slotLi: 'flex min-h-[27px] items-center justify-between gap-3 border-b border-border py-1',
  compact:
    'flex items-center gap-2.5 border-t border-dashed border-hatch-edge pt-1.5 text-[12.5px] text-muted-foreground',
  select:
    'h-7 max-w-[260px] min-w-0 rounded-[7px] border border-input bg-muted px-2 font-mono text-[12px] text-foreground',
} as const

function changeText(diff: SlotDiff, sys: SystemDiff, tools: ToolsDiff): string {
  if (diff.change === 'unavailable') {
    return t('inspector.slotUnavailable')
  }
  if (diff.name === 'system') {
    return t(sys.change === 'changed' ? 'compare.changed' : 'compare.same')
  }
  if (diff.name === 'tools') {
    return tools.change !== 'changed'
      ? t('compare.same')
      : !tools.names
        ? t('compare.toolsChangedNoNames')
        : [...tools.names.added.map(n => `+${n}`), ...tools.names.removed.map(n => `−${n}`)].join(' ')
          || t('compare.changed')
  }
  if (!diff.added.length && !diff.removed.length) {
    return t('compare.noChange')
  }
  return [
    diff.added.length ? `+${num(diff.added.length)}` : '',
    diff.removed.length ? `−${num(diff.removed.length)}` : '',
    diff.unchanged.length ? t('compare.kept', { count: num(diff.unchanged.length) }) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function CompareBody(p: {
  result: ContextDiffResult
  selectedId: string
  label: (id: string) => string
  state: WorkspaceState
}) {
  const model = () => p.state.model()
  const both = () => (p.result.inputTokens.status === 'both' ? p.result.inputTokens : undefined)
  const compactions = () =>
    p.result.compactionIds.flatMap(id => {
      const e = model().byId.get(id)
      return e?.kind === 'compaction' ? [e] : []
    })
  const side = (id: string) => (
    <span class={cx('font-medium', id === p.selectedId ? 'text-foreground' : 'text-muted-foreground')}>
      {p.label(id)}
      {id === p.selectedId && <span class="ml-1.5 text-[12px] font-normal text-subtle">{t('compare.selected')}</span>}
    </span>
  )
  const slotChanged = (d: SlotDiff) =>
    d.change !== 'unavailable'
    && (d.name === 'system'
      ? p.result.system.change === 'changed'
      : d.name === 'tools'
        ? p.result.tools.change === 'changed'
        : d.added.length > 0 || d.removed.length > 0)
  return (
    <>
      <div class="flex flex-col gap-2" data-testid="compare-summary">
        <div class="flex flex-wrap items-baseline gap-x-2 text-[13px]">
          {side(p.result.beforeId)}
          <span class="text-subtle">→</span>
          {side(p.result.afterId)}
        </div>
        {both() ? (
          <div class="font-mono text-[22px] font-medium tracking-[-0.02em]" data-testid="compare-tokens">
            {formatTokens(both()!.before)} → {formatTokens(both()!.after)}{' '}
            <span class="text-[13px] font-normal tracking-normal text-muted-foreground">
              {signed(both()!.delta)} {t('compare.inputTokens')}
            </span>
          </div>
        ) : (
          <p class="m-0 text-[12.5px] text-subtle" data-testid="compare-tokens-unavailable">
            {t('compare.tokensUnavailable')}
          </p>
        )}
        <For each={compactions()}>
          {e => (
            <div class={S.compact} data-testid="compare-compaction">
              <span>{t('inspector.titles.compaction')}</span>
              {e.payload.trigger && <span class="text-subtle">{e.payload.trigger}</span>}
              <span class="font-mono text-[12px]">
                {e.payload.preTokens === undefined && e.payload.postTokens === undefined
                  ? t('compare.noCount')
                  : `${tok(e.payload.preTokens)} → ${tok(e.payload.postTokens)}`}
              </span>
            </div>
          )}
        </For>
      </div>
      <div class="flex flex-col gap-2">
        <h3 class="section-label m-0 text-muted-foreground">{t('compare.bySlot')}</h3>
        <ul class="m-0 flex list-none flex-col p-0" data-testid="compare-slots">
          <For each={p.result.slots}>
            {d => {
              const chg = slotChanged(d)
              const st = d.change === 'unavailable' ? 'unavailable' : d.after
              return (
                <li
                  class={S.slotLi}
                  data-slot={d.name}
                  data-change={d.change === 'unavailable' ? 'unavailable' : chg ? 'changed' : 'same'}
                >
                  <span class="flex shrink-0 items-center gap-[9px] text-[13px] text-foreground">
                    <SlotSwatch slot={{ name: d.name, status: st }} />
                    {t(`inspector.slots.${d.name}`)}
                  </span>
                  <span
                    class={cx(
                      'min-w-0 text-right font-mono text-[12px] break-words',
                      chg ? 'text-foreground' : 'text-subtle',
                    )}
                  >
                    {changeText(d, p.result.system, p.result.tools)}
                    {d.change === 'compared' && d.before !== d.after && (
                      <span class="ml-2 text-subtle">
                        {t('compare.statusChange', {
                          before: t(d.before === 'empty' ? 'inspector.slotEmpty' : 'compare.present'),
                          after: t(d.after === 'empty' ? 'inspector.slotEmpty' : 'compare.present'),
                        })}
                      </span>
                    )}
                  </span>
                </li>
              )
            }}
          </For>
        </ul>
        <p class="m-0 text-[12px] leading-normal text-subtle">{t('compare.countsNote')}</p>
      </div>
      <EventIdList
        title={t('compare.entered')}
        ids={p.result.entered}
        empty={t('compare.noneEntered')}
        testId="compare-entered"
        showAllLabel={c => t('compare.showAll', { count: c })}
        model={model()}
        onSelectEvent={p.state.reveal}
      />
      <EventIdList
        title={t('compare.compacted')}
        ids={p.result.compacted}
        empty={t('compare.noneCompacted')}
        struck
        testId="compare-compacted"
        showAllLabel={c => t('compare.showAll', { count: c })}
        model={model()}
        onSelectEvent={p.state.reveal}
      />
      {p.result.left.length > 0 && (
        <p class="m-0 text-[12px] text-subtle">{t('compare.leftNote', { count: num(p.result.left.length) })}</p>
      )}
    </>
  )
}

const empty = (key: 'compare.selectRequest' | 'compare.noOther') => (
  <p class="m-0 text-[13px] text-subtle" data-testid="compare-empty">
    {t(key)}
  </p>
)

export function ContextCompare(props: { state: WorkspaceState; eventId: string }) {
  const model = () => props.state.model()
  const choices = createMemo(() => compareChoices(model(), props.eventId))
  const target = () => compareTarget(choices(), props.state.comparePick())
  const diff = createMemo(() => (target() ? diffContext(model().trace, target()!, props.eventId) : undefined))
  const compared = () => {
    const d = diff()
    return d?.status === 'compared' ? d : undefined
  }
  const label = (id: string) => `${t('inspector.titles.request')} #${model().ordinals.get(id) ?? '?'}`
  return (
    <>
      {!model().requests.has(props.eventId) ? (
        empty('compare.selectRequest')
      ) : !choices().options.length ? (
        empty('compare.noOther')
      ) : (
        <div class="flex flex-col gap-[18px]" data-testid="context-compare">
          <div class="flex flex-col gap-2.5">
            <div class="flex items-center justify-between gap-3">
              <label class="section-label m-0 text-muted-foreground" for="compare-pick">
                {t('compare.with')}
              </label>
              <select
                id="compare-pick"
                class={S.select}
                data-testid="compare-pick"
                value={target() ?? ''}
                onChange={e => props.state.compareWith(e.currentTarget.value)}
              >
                <For each={choices().options}>
                  {o => (
                    <option
                      value={o.id}
                    >{`${label(o.id)} · ${o.inputTokens !== undefined ? formatTokens(o.inputTokens) : t('compare.noCount')}`}</option>
                  )}
                </For>
              </select>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              {choices().previous && (
                <Btn
                  class={chip(target() === choices().previous)}
                  data-testid="compare-previous"
                  onClick={() => props.state.compareWith(choices().previous)}
                >
                  {t('compare.previous')}
                </Btn>
              )}
              {choices().beforeCompaction && (
                <Btn
                  class={chip(target() === choices().beforeCompaction)}
                  data-testid="compare-before-compaction"
                  onClick={() => props.state.compareWith(choices().beforeCompaction)}
                >
                  {t('compare.beforeCompaction')}
                </Btn>
              )}
              <span class="text-[12px] text-subtle">{t('compare.timelineHint')}</span>
            </div>
          </div>
          {diff()?.status === 'rejected' && (
            <p class="m-0 text-[13px] text-subtle" data-testid="compare-rejected">
              {t('compare.rejected')}
            </p>
          )}
          <Show when={compared()} keyed>
            {res => <CompareBody result={res} selectedId={props.eventId} label={label} state={props.state} />}
          </Show>
        </div>
      )}
    </>
  )
}
