import type { Dictionary } from '@/i18n/dictionary.en.ts'
import { cx } from '@/lib/cva.ts'
import { TableHead } from './table-head.tsx'

/** A sketch of Compare sessions: each metric with run A, run B, and the change. Sample numbers. */
export function CompareFigure({ t }: { t: Dictionary }) {
  const f = t.answers.figure
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-1.5 font-mono text-[11px]" aria-hidden="true">
      <TableHead labels={[f.metric, 'A→B', f.change]} />
      {f.compareRows.flatMap(row =>
        [row.metric, `${row.a}→${row.b}`, row.change].map((cell, column) => (
          <div
            key={`${row.metric}:${column}`}
            // The metric wraps where the card is at its narrowest, instead of being cut.
            className={cx(
              'min-w-0 py-1',
              column > 0 && 'truncate',
              column === 1 && 'text-right text-muted-foreground',
              column === 2 && 'text-right',
            )}
          >
            {cell}
          </div>
        )),
      )}
    </div>
  )
}
