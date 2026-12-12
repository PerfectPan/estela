import type { LedgerFilter, LedgerLayout } from '@/workspace/model/ledger-model.ts'
import type { MessageKey } from '@/i18n/locale.ts'
import { For, Show } from 'solid-js'
import { EyeIcon, SearchIcon } from '@/components/icons.tsx'
import { locale, translate as t } from '@/i18n/locale.ts'
import { cx } from '@/lib/cva'
import { formatNumber } from '@/lib/format.ts'

const CHIPS: { id: LedgerFilter; label: MessageKey }[] = [
  { id: 'all', label: 'ledger.all' },
  { id: 'requests', label: 'ledger.requests' },
  { id: 'tools', label: 'ledger.tools' },
  { id: 'failures', label: 'ledger.failures' },
]

const LAYOUTS: { id: LedgerLayout; label: MessageKey; testId: string }[] = [
  { id: 'turns', label: 'ledger.layoutTurns', testId: 'layout-turns' },
  { id: 'lanes', label: 'ledger.layoutLanes', testId: 'layout-lanes' },
]

/** The toolbar wraps as a group when the inspector leaves little room for the ledger. */
export function LedgerToolbar(props: {
  filter: LedgerFilter
  onFilter: (filter: LedgerFilter) => void
  failures: number
  layout: LedgerLayout
  onLayout: (layout: LedgerLayout) => void
  dim: boolean
  onDim: (dim: boolean) => void
  finding: boolean
  onFind: () => void
  follow?: {
    following: boolean
    error?: string
    onToggle: () => void
  }
  embedded?: boolean
}) {
  const chipPad = () => (props.embedded ? 'px-2 text-[12.5px]' : 'px-2.5 text-[13px]')
  return (
    <div
      class={cx(
        '@container flex min-h-[42px] shrink-0 flex-wrap items-center justify-between border-b border-border py-1',
        props.embedded ? 'gap-x-2 gap-y-1 px-4' : 'gap-x-3 gap-y-1 pr-4 pl-5',
      )}
    >
      <div
        class={cx('flex items-center', props.embedded ? 'gap-1' : 'gap-2')}
        role="radiogroup"
        aria-label={t('ledger.filterLabel')}
      >
        <For each={CHIPS}>
          {chip => (
            <button
              type="button"
              role="radio"
              aria-checked={props.filter === chip.id}
              class={cx(
                'flex items-center gap-1.5 rounded-[7px] border py-1 whitespace-nowrap',
                chipPad(),
                props.filter === chip.id
                  ? 'border-input bg-muted text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
              onClick={() => props.onFilter(chip.id)}
            >
              {t(chip.label)}
              <Show when={chip.id === 'failures' && props.failures > 0}>
                <span class="font-mono text-[11px] text-destructive">{formatNumber(props.failures, locale())}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <div class={cx('flex items-center', props.embedded ? 'gap-1.5' : 'gap-2')}>
        <button
          type="button"
          class="flex h-[28px] items-center gap-1.5 rounded-[7px] border border-input px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={t('find.label')}
          aria-keyshortcuts="/"
          aria-expanded={props.finding}
          title={t('find.label')}
          data-testid="find-in-session"
          onClick={props.onFind}
        >
          <SearchIcon />
          <kbd class="font-mono text-[11px]" aria-hidden="true">
            /
          </kbd>
        </button>
        <div class="flex items-center gap-1" role="radiogroup" aria-label={t('ledger.layoutLabel')}>
          <For each={LAYOUTS}>
            {item => (
              <button
                type="button"
                role="radio"
                aria-checked={props.layout === item.id}
                class={cx(
                  'flex items-center gap-1.5 rounded-[7px] border py-1 text-[12.5px] whitespace-nowrap',
                  props.embedded ? 'px-2' : 'px-2.5',
                  props.layout === item.id
                    ? 'border-input bg-muted text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
                data-testid={item.testId}
                onClick={() => props.onLayout(item.id)}
              >
                {t(item.label)}
              </button>
            )}
          </For>
        </div>
        <button
          type="button"
          aria-pressed={props.dim}
          title={t('ledger.dimHidden')}
          aria-label={t('ledger.dimHidden')}
          class={cx(
            'flex items-center rounded-[7px] border px-2 py-1 text-[12.5px] whitespace-nowrap',
            props.embedded ? 'gap-1.5' : 'gap-2',
            props.dim
              ? 'border-input bg-muted text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
          data-testid="dim-hidden"
          onClick={() => props.onDim(!props.dim)}
        >
          <EyeIcon />
          <span class={props.embedded ? undefined : '@min-[830px]:hidden'}>{t('ledger.dimHiddenCompact')}</span>
          <Show when={!props.embedded}>
            <span class="hidden @min-[830px]:inline">{t('ledger.dimHidden')}</span>
          </Show>
        </button>
        <Show when={props.follow}>
          {follow => (
            <button
              type="button"
              aria-pressed={follow().following}
              title={
                follow().error
                  ? t('ledger.followError', { reason: follow().error! })
                  : t(follow().following ? 'ledger.followPauseHint' : 'ledger.followResumeHint')
              }
              class={cx(
                'flex items-center gap-1.5 rounded-[7px] border px-2 py-1 text-[12.5px] whitespace-nowrap',
                follow().error
                  ? 'border-destructive/60 bg-muted text-foreground'
                  : follow().following
                    ? 'border-input bg-muted text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
              data-testid="follow-toggle"
              data-state={follow().error ? 'error' : follow().following ? 'live' : 'paused'}
              onClick={() => follow().onToggle()}
            >
              <span
                aria-hidden="true"
                class={cx(
                  'size-1.5 shrink-0 rounded-full',
                  follow().error ? 'bg-destructive' : follow().following ? 'bg-kind-user' : 'bg-subtle',
                )}
              />
              {t(follow().following ? 'ledger.followLive' : 'ledger.followPaused')}
            </button>
          )}
        </Show>
      </div>
    </div>
  )
}
