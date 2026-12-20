import { createMemo, For } from 'solid-js'
import { Btn, Icon } from '@/components/common.tsx'
import { num } from '@/i18n/locale-format.ts'
import { plural, translate as t, type MessageKey } from '@/i18n/locale.ts'
import { isShortened } from '@/lib/event-text.ts'
import { cx } from '@/lib/format.ts'
import type { LedgerFilter, LedgerLayout } from '../model/ledger-model.ts'
import type { FollowControl } from '../model/load-session.ts'
import type { WorkspaceState } from '../model/workspace-state.ts'

const CHIPS: readonly LedgerFilter[] = ['all', 'requests', 'tools', 'failures']
const LAYOUTS: readonly (readonly [LedgerLayout, MessageKey])[] = [
  ['turns', 'ledger.layoutTurns'],
  ['lanes', 'ledger.layoutLanes'],
]

const S = {
  bar: '@container flex min-h-[42px] shrink-0 flex-wrap items-center justify-between border-b border-border py-1',
  sBar: 'flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border bg-secondary px-4 py-1.5',
  sBox: 'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[7px] border border-input bg-background px-2.5 text-muted-foreground focus-within:border-ring',
  sIn: 'min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-subtle',
  nav: 'grid size-7 shrink-0 place-items-center rounded text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground disabled:opacity-40',
  find: 'flex h-[28px] items-center gap-1.5 rounded-[7px] border border-input px-2 text-muted-foreground hover:bg-accent hover:text-foreground',
  chip: 'flex items-center gap-1.5 rounded-[7px] border py-1 whitespace-nowrap',
  on: 'border-input bg-muted text-foreground',
  off: 'border-transparent text-muted-foreground hover:text-foreground',
} as const

export function SearchBar(p: { state: WorkspaceState; input: (el: HTMLInputElement) => void; onClose: () => void }) {
  const search = p.state.search
  const shortened = createMemo(() => p.state.model().trace.events.some(isShortened))
  const total = () => search.matches().length
  const status = () => {
    if (!search.pattern()) {
      return ''
    }
    const count = num(total())
    return search.index() < 0
      ? plural(total(), 'find.countOne', 'find.count', count)
      : t('find.progress', { index: num(search.index() + 1), count })
  }
  function onKey(e: KeyboardEvent): void {
    if (e.isComposing || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) {
      return
    }
    if (e.key === 'Escape') {
      p.onClose()
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      search.jump(e.shiftKey ? -1 : 1)
    } else {
      return
    }
    e.preventDefault()
    e.stopPropagation()
  }
  const nav = (
    lbl: MessageKey,
    ks: string,
    hint: string,
    fn: () => void,
    ic: 'chevronDown' | 'close',
    cls?: string,
    dis?: boolean,
  ) => (
    <Btn
      class={S.nav}
      aria-label={t(lbl)}
      aria-keyshortcuts={ks}
      title={`${t(lbl)} (${hint})`}
      disabled={dis}
      onClick={fn}
    >
      <Icon name={ic} size={16} class={cls} />
    </Btn>
  )
  return (
    <div role="search" aria-label={t('find.label')} class={S.sBar} on:keydown={onKey}>
      <div class="flex min-w-0 flex-[1_1_340px] items-center gap-1">
        <div class={S.sBox}>
          <Icon name="search" class="shrink-0" />
          <input
            ref={p.input}
            type="search"
            aria-label={t('find.label')}
            placeholder={t('find.label')}
            aria-describedby={shortened() ? 'search-scope' : undefined}
            autocomplete="off"
            spellcheck={false}
            maxlength={4096}
            class={S.sIn}
            value={search.query()}
            onInput={e => search.setQuery(e.currentTarget.value)}
          />
          <span role="status" class="shrink-0 font-mono text-[11.5px]">
            {status()}
          </span>
        </div>
        {nav(
          'find.previous',
          'Shift+Enter',
          'Shift+Enter',
          () => search.jump(-1),
          'chevronDown',
          'rotate-180',
          !total(),
        )}
        {nav('find.next', 'Enter', 'Enter', () => search.jump(1), 'chevronDown', undefined, !total())}
        {nav('find.close', 'Escape', 'Esc', p.onClose, 'close')}
      </div>
      {shortened() && (
        <span id="search-scope" class="text-[12px] text-muted-foreground">
          {t('find.shortened')}
        </span>
      )}
    </div>
  )
}

export function LedgerToolbar(props: {
  state: WorkspaceState
  finding: boolean
  follow?: FollowControl
  embedded?: boolean
  onFind: () => void
}) {
  const s = props.state
  const emb = props.embedded
  const follow = () => (props.follow?.supported() ? props.follow : undefined)
  const barCls = cx(S.bar, emb ? 'gap-x-2 gap-y-1 px-4' : 'gap-x-3 gap-y-1 pr-4 pl-5')
  const chipCls = (on: boolean, sz = 'text-[12.5px]') => cx(S.chip, sz, emb ? 'px-2' : 'px-2.5', on ? S.on : S.off)
  const dimCls = () => cx(S.chip, 'px-2 text-[12.5px]', emb ? 'gap-1.5' : 'gap-2', s.dim() ? S.on : S.off)
  const followBtn = () => {
    const f = follow()
    if (!f) {
      return null
    }
    const [err, live] = [f.error(), f.following()]
    const tip = err
      ? t('ledger.followError', { reason: err })
      : t(live ? 'ledger.followPauseHint' : 'ledger.followResumeHint')
    const cls = cx(
      S.chip,
      'px-2 text-[12.5px]',
      err ? 'border-destructive/60 bg-muted text-foreground' : live ? S.on : S.off,
    )
    const dot = cx('size-1.5 shrink-0 rounded-full', err ? 'bg-destructive' : live ? 'bg-kind-user' : 'bg-subtle')
    return (
      <Btn
        aria-pressed={live}
        title={tip}
        class={cls}
        data-testid="follow-toggle"
        data-state={err ? 'error' : live ? 'live' : 'paused'}
        onClick={() => f.toggle()}
      >
        <span aria-hidden="true" class={dot} />
        {t(live ? 'ledger.followLive' : 'ledger.followPaused')}
      </Btn>
    )
  }

  return (
    <div class={barCls}>
      <div
        class={cx('flex items-center', emb ? 'gap-1' : 'gap-2')}
        role="radiogroup"
        aria-label={t('ledger.filterLabel')}
      >
        <For each={CHIPS}>
          {id => (
            <Btn
              role="radio"
              aria-checked={s.filter() === id}
              class={chipCls(s.filter() === id, emb ? 'text-[12.5px]' : 'text-[13px]')}
              onClick={() => s.setFilter(id)}
            >
              {t(`ledger.${id}`)}
              {id === 'failures' && s.failures() > 0 && (
                <span class="font-mono text-[11px] text-destructive">{num(s.failures())}</span>
              )}
            </Btn>
          )}
        </For>
      </div>
      <div class={cx('flex items-center', emb ? 'gap-1.5' : 'gap-2')}>
        <Btn
          class={S.find}
          aria-label={t('find.label')}
          aria-keyshortcuts="/"
          aria-expanded={props.finding}
          title={t('find.label')}
          data-testid="find-in-session"
          onClick={props.onFind}
        >
          <Icon name="search" />
          <kbd class="font-mono text-[11px]" aria-hidden="true">
            /
          </kbd>
        </Btn>
        <div class="flex items-center gap-1" role="radiogroup" aria-label={t('ledger.layoutLabel')}>
          <For each={LAYOUTS}>
            {([id, lbl]) => (
              <Btn
                role="radio"
                aria-checked={s.layout() === id}
                class={chipCls(s.layout() === id)}
                data-testid={`layout-${id}`}
                onClick={() => s.setLayout(id)}
              >
                {t(lbl)}
              </Btn>
            )}
          </For>
        </div>
        <Btn
          aria-pressed={s.dim()}
          title={t('ledger.dimHidden')}
          aria-label={t('ledger.dimHidden')}
          class={dimCls()}
          data-testid="dim-hidden"
          onClick={() => s.setDim(!s.dim())}
        >
          <Icon name="eye" />
          <span class={emb ? undefined : '@min-[830px]:hidden'}>{t('ledger.dimHiddenCompact')}</span>
          {!emb && <span class="hidden @min-[830px]:inline">{t('ledger.dimHidden')}</span>}
        </Btn>
        {followBtn()}
      </div>
    </div>
  )
}
