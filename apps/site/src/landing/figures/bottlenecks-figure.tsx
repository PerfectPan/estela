import type { Dictionary } from '@/i18n/dictionary.en.ts'
import { cx } from '@/lib/cva.ts'
import { TableHead } from './table-head.tsx'

/** A sketch of the Bottlenecks panel's tool calls table: the tool ranked first is selected. Sample numbers. */
export function BottlenecksFigure({ t }: { t: Dictionary }) {
  const f = t.answers.figure
  const first = f.toolRows[0]?.tool
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] gap-x-1.5 font-mono text-[11px]" aria-hidden="true">
      <p className="col-span-4 text-muted-foreground">{f.toolCalls}</p>
      <TableHead labels={['', f.calls, f.failedCalls, f.totalTime]} />
      {f.toolRows.flatMap(row =>
        [row.tool, row.calls, row.failed, row.time].map((cell, column) => (
          <div
            key={`${row.tool}:${column}`}
            className={cx(
              'truncate py-1',
              column > 0 && 'text-right text-muted-foreground',
              column === 0 && row.tool === first && 'rounded-[3px] bg-accent text-foreground',
              column === 2 && row.failed !== '0' && 'text-destructive',
            )}
          >
            {cell}
          </div>
        )),
      )}
    </div>
  )
}
