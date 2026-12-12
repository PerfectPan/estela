import type { SessionComparison } from '@rivus/estela-kernel'
import { createSignal, For, Show } from 'solid-js'
import { comparisonText as c } from '@/i18n/comparison.ts'
import { locale, translate as t } from '@/i18n/locale.ts'
import { formatNumber } from '@/lib/format.ts'
import { escapeBidi } from '@/lib/preview.ts'
import { ValueCell } from './value-cell.tsx'

const columns = ['calls', 'paired', 'failures', 'failureRate', 'elapsed', 'bytes'] as const
const rows = ['a', 'b', 'delta'] as const
const PAGE = 20

export function Tools(props: { data: SessionComparison }) {
  const [limit, setLimit] = createSignal(PAGE)
  const more = () => props.data.tools.length - limit()
  const shortened = () => props.data.tools.some(tool => tool.bytes.a.shortened || tool.bytes.b.shortened)
  return (
    <section>
      <div class="compare-heading">
        <h2>{t('bottlenecks.tools')}</h2>
        <span>{c('scope')}</span>
      </div>
      <Show when={props.data.tools.length} fallback={<p class="compare-note">{t('bottlenecks.empty')}</p>}>
        <p class="compare-note">{c('toolNote')}</p>
        <Show when={shortened()}>
          <p class="compare-note">{c('shortened')}</p>
        </Show>
        <div class="overflow-x-auto">
          <table class="compare-table tool-comparison" aria-label={t('bottlenecks.tools')}>
            <thead>
              <tr>
                <th scope="col">{t('inspector.titles.tool')}</th>
                <th scope="col">{t('common.session')}</th>
                <For each={columns}>
                  {key => (
                    <th scope="col">
                      {key === 'failureRate' ? c('failureRate') : t(`bottlenecks.${key === 'elapsed' ? 'total' : key}`)}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <For each={props.data.tools.slice(0, limit())}>
              {tool => (
                <tbody>
                  <For each={rows}>
                    {row => (
                      <tr>
                        <Show when={row === 'a'}>
                          <th scope="rowgroup" rowSpan={3}>
                            <bdi dir="auto">
                              {tool.name === undefined ? t('bottlenecks.unnamed') : escapeBidi(tool.name)}
                            </bdi>
                          </th>
                        </Show>
                        <th scope="row">{row === 'delta' ? c('delta') : row.toUpperCase()}</th>
                        <For each={columns}>{key => <ValueCell field={key} metric={tool[key]} column={row} />}</For>
                      </tr>
                    )}
                  </For>
                </tbody>
              )}
            </For>
          </table>
        </div>
        <Show when={more() > 0}>
          <button type="button" class="compare-action" onClick={() => setLimit(n => n + PAGE)}>
            {t('bottlenecks.more', { count: formatNumber(more(), locale()) })}
          </button>
        </Show>
      </Show>
    </section>
  )
}
