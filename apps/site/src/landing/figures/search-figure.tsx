import { Fragment } from 'react'
import type { Dictionary } from '@/i18n/dictionary.en.ts'
import { cx } from '@/lib/cva.ts'
import { SearchIcon } from '@/components/icons.tsx'

/** A sketch of the session browser's search: a query, the rows that match it, and the event a row opens. */
export function SearchFigure({ t }: { t: Dictionary }) {
  const f = t.answers.figure
  return (
    <div className="font-mono text-[11px]" aria-hidden="true">
      <p className="flex h-8 items-center gap-2 rounded-md border border-input bg-background px-3">
        <SearchIcon size={14} className="shrink-0 text-subtle" />
        <span className="truncate text-foreground">{f.searchQuery}</span>
      </p>
      <ul className="mt-3 space-y-1">
        {f.searchHits.map((hit, index) => (
          <li
            key={hit}
            className={cx(
              '-mx-1.5 flex items-center gap-2.5 rounded-[4px] px-1.5 py-1',
              index === 0 && 'bg-background',
            )}
          >
            <span className="min-w-0 flex-1 truncate text-foreground">
              {hit.split(f.searchQuery).map((part, partIndex) => (
                <Fragment key={partIndex}>
                  {partIndex > 0 ? (
                    <mark className="rounded-[2px] bg-[color-mix(in_srgb,var(--kind-user)_30%,transparent)] text-foreground">
                      {f.searchQuery}
                    </mark>
                  ) : null}
                  {part}
                </Fragment>
              ))}
            </span>
            {index === 0 ? (
              <span className="shrink-0 rounded-[3px] border border-input bg-background px-1.5 text-muted-foreground">
                {f.openEvent}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
