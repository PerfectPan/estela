import { cx } from '@/lib/cva.ts'

/** The header row of a table figure: a label per column, right-aligned from the second. */
export function TableHead({ labels }: { readonly labels: string[] }) {
  return labels.map((label, column) => (
    <div key={column} className={cx('truncate border-b border-border py-1 text-subtle', column > 0 && 'text-right')}>
      {label}
    </div>
  ))
}
