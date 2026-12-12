import type { TraceEvent } from '@rivus/estela-schema'
import type { LedgerModel } from './ledger-model.ts'
import { eventMatcher } from '@rivus/estela-kernel'
import { batch, createMemo, createSignal } from 'solid-js'

export interface EventMatch {
  event: TraceEvent
  text: string
  pattern: RegExp
}

interface Results {
  matcher: NonNullable<ReturnType<typeof eventMatcher>>
  resetGen: number | undefined
  scanned: number
  matches: EventMatch[]
}

/** The cursor is the last explicit jump, independent of the inspector tab and of background updates. */
export function createEventSearch(
  model: () => LedgerModel,
  resetGen: () => number | undefined,
  reveal: (event: TraceEvent) => void,
) {
  const [query, writeQuery] = createSignal('')
  const [cursor, setCursor] = createSignal<string>()
  const matcher = createMemo(() => eventMatcher(query()))
  const results = createMemo<Results | undefined>(previous => {
    const current = matcher()
    if (!current) {
      return undefined
    }
    const { trace, byId, locate } = model()
    const generation = resetGen()
    // Why: only a verified append preserves all previous events. A reset can reuse both ids and positions.
    const base =
      generation !== undefined && previous?.matcher === current && previous.resetGen === generation
        ? previous
        : undefined
    const addressable = (event: TraceEvent) => byId.get(event.id) === event && locate.has(event.id)
    const matches = base?.matches.filter(hit => addressable(hit.event)) ?? []
    for (let i = base?.scanned ?? 0; i < trace.events.length; i++) {
      const event = trace.events[i]!
      const text = current.find(event)
      if (text !== undefined && addressable(event)) {
        matches.push({ event, text, pattern: current.pattern })
      }
    }
    return { matcher: current, resetGen: generation, scanned: trace.events.length, matches }
  })
  const matches = () => results()?.matches ?? []
  const positions = createMemo(() => {
    const byId = new Map<string, number>()
    for (const [i, hit] of matches().entries()) {
      byId.set(hit.event.id, i)
    }
    return byId
  })
  const position = (id: string | undefined) => (id === undefined ? -1 : (positions().get(id) ?? -1))
  const matchFor = (id: string | undefined) => matches()[position(id)]
  const index = () => position(cursor())
  const current = () => matches()[index()]

  function setQuery(value: string): void {
    batch(() => {
      writeQuery(value)
      setCursor(undefined)
    })
  }

  function jump(step: 1 | -1): void {
    const list = matches()
    if (!list.length) {
      return
    }
    const from = index() < 0 && step < 0 ? 0 : index()
    const hit = list[(from + step + list.length) % list.length]!
    batch(() => {
      setCursor(hit.event.id)
      reveal(hit.event)
    })
  }

  return { query, setQuery, pattern: () => matcher()?.pattern, matches, index, current, jump, setCursor, matchFor }
}
