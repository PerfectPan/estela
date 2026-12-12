import type { ToolBreakdown } from '@rivus/estela-kernel'
import type { WorkspaceState } from '../model/workspace-state.ts'
import { For, Show, createMemo, createSignal } from 'solid-js'
import { ChevronDownIcon } from '@/components/icons.tsx'
import { locale, translate as t } from '@/i18n/locale.ts'
import { formatNumber } from '@/lib/format.ts'
import { ToolRow } from './tool-row.tsx'

const columns = {
  calls: tool => tool.calls,
  paired: tool => tool.paired,
  failures: tool => tool.failures,
  timed: tool => tool.timing?.count,
  total: tool => tool.timing?.totalMs,
  average: tool => tool.timing?.averageMs,
  slowest: tool => tool.timing?.maxMs,
  bytes: tool => tool.output?.bytes,
  largest: tool => tool.output?.largestBytes,
} satisfies Record<string, (tool: ToolBreakdown) => number | undefined>

type Column = keyof typeof columns
const keys = Object.keys(columns) as Column[]
const PAGE = 25

export function ToolTable(props: { tools: ReadonlyMap<string | undefined, ToolBreakdown>; state: WorkspaceState }) {
  const [column, setColumn] = createSignal<Column>('calls')
  const [ascending, setAscending] = createSignal(false)
  const [limit, setLimit] = createSignal(PAGE)
  const sorted = createMemo(() => {
    const value = columns[column()]
    const direction = ascending() ? 1 : -1
    return [...props.tools.entries()].sort(([, a], [, b]) => {
      const left = value(a)
      const right = value(b)
      if (left === undefined || right === undefined) {
        return Number(left === undefined) - Number(right === undefined)
      }
      return (left - right) * direction
    })
  })
  const names = createMemo(() =>
    sorted()
      .slice(0, limit())
      .map(([name]) => name),
  )
  const highest = createMemo(() => {
    const value = columns[column()]
    const top = ascending() ? sorted().findLast(([, tool]) => value(tool) !== undefined) : sorted()[0]
    return top && value(top[1])
  })
  const relative = (tool: ToolBreakdown) => {
    const max = highest()
    const amount = columns[column()](tool)
    return max && amount !== undefined ? amount / max : 0
  }
  function sort(next: Column): void {
    setAscending(next === column() && !ascending())
    setColumn(next)
  }
  return (
    <div class="mt-2 max-h-[198px] overflow-auto">
      <table
        class="w-full border-separate text-right whitespace-nowrap [border-spacing:0]"
        aria-label={t('bottlenecks.tools')}
      >
        <thead class="sticky top-0 z-10 bg-secondary text-muted-foreground">
          <tr>
            <th scope="col" class="sticky left-0 bg-secondary pr-2 text-left font-medium">
              {t('timeline.legendTool')}
            </th>
            <For each={keys}>
              {key => (
                <th
                  scope="col"
                  class="px-2 font-medium"
                  aria-sort={column() === key ? (ascending() ? 'ascending' : 'descending') : undefined}
                >
                  <button
                    type="button"
                    class="inline-flex h-7 cursor-pointer items-center justify-end gap-1 hover:text-foreground"
                    classList={{ 'text-foreground': column() === key }}
                    onClick={() => sort(key)}
                  >
                    {t(`bottlenecks.${key}`)}
                    <Show when={column() === key}>
                      <ChevronDownIcon size={12} class={ascending() ? 'rotate-180' : ''} />
                    </Show>
                  </button>
                </th>
              )}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={names()}>
            {name => (
              <Show when={props.tools.get(name)}>
                {tool => <ToolRow name={name} tool={tool()} fraction={relative(tool())} state={props.state} />}
              </Show>
            )}
          </For>
        </tbody>
      </table>
      <Show when={limit() < props.tools.size}>
        <button
          type="button"
          class="sticky left-0 py-2 text-link hover:underline"
          onClick={() => setLimit(n => n + PAGE)}
        >
          {t('bottlenecks.more', { count: formatNumber(props.tools.size - limit(), locale()) })}
        </button>
      </Show>
    </div>
  )
}
