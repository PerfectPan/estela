import type { Dictionary } from '@/i18n/dictionary.en.ts'
import type { SessionShape } from '@/scene/session-shape.ts'
import { SearchIcon } from '@/components/icons.tsx'

// Steps of the main lane where the sample query matches.
const MATCH_STEPS = [6, 19, 31]

/** A sketch of Find in session: the query with its position among the matches, and the matches on the timeline. */
export function FindFigure({ shape, t }: { shape: SessionShape; t: Dictionary }) {
  const f = t.answers.figure
  const x = (step: number) => 10 + step * 8.4
  const h = (tokens: number) => (tokens / shape.maxTokens) * 34
  return (
    <div className="font-mono text-[12px]" aria-hidden="true">
      <p className="flex h-8 items-center gap-2 rounded-md border border-input bg-background px-3">
        <SearchIcon size={14} className="shrink-0 text-subtle" />
        <span className="flex-1 truncate text-foreground">{f.searchQuery}</span>
        <span className="text-[11px] text-muted-foreground">{f.findProgress}</span>
      </p>
      <svg viewBox="0 0 320 66" className="mt-2 h-auto w-full" aria-hidden="true">
        <line x1="0" x2="320" y1="42.5" y2="42.5" stroke="var(--input)" />
        {shape.main.map(bar => (
          <rect
            key={bar.step}
            x={x(bar.step) - 2.4}
            y={42 - h(bar.tokens)}
            width="4.8"
            height={h(bar.tokens)}
            rx="0.8"
            fill="var(--kind-request)"
            opacity={bar.shadowed ? 0.4 : 1}
          />
        ))}
        {MATCH_STEPS.map(step => (
          <rect key={step} x={x(step) - 3} y="49" width="6" height="6" rx="1" fill="var(--kind-user)" />
        ))}
      </svg>
    </div>
  )
}
