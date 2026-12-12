import type { TraceEvent } from '@rivus/estela-schema'
import { isPlainObject, isPrimitive } from 'es-toolkit/predicate'
import { escapeRegExp } from 'es-toolkit/string'

/** Match a recorded key or value, before JSON formatting adds quotes, escapes and punctuation. */
function matchValue(value: unknown, pattern: RegExp): string | undefined {
  if (isPrimitive(value)) {
    if (value == null) {
      return undefined
    }
    const text = String(value)
    return pattern.test(text) ? text : undefined
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = matchValue(item, pattern)
      if (found !== undefined) {
        return found
      }
    }
  } else if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (pattern.test(key)) {
        return key
      }
      const found = matchValue(item, pattern)
      if (found !== undefined) {
        return found
      }
    }
  }
  return undefined
}

/** One literal Unicode pattern per query. Return the first matching field of each event in its original case. */
export function eventMatcher(query: string) {
  if (!query.trim()) {
    return undefined
  }
  const pattern = new RegExp(escapeRegExp(query), 'iu')
  const match = (text: string | undefined) => (text && pattern.test(text) ? text : undefined)
  function find(event: TraceEvent): string | undefined {
    switch (event.kind) {
      case 'user':
      case 'assistant':
        return match(event.payload.text)
      case 'reasoning':
        return event.payload.redacted ? undefined : match(event.payload.text)
      case 'tool_call':
        return match(event.payload.name) ?? match(event.payload.title) ?? matchValue(event.payload.args, pattern)
      case 'tool_result':
        return matchValue(event.payload.output, pattern)
      case 'request':
        return match(event.payload.model) ?? match(event.payload.finishReason)
      case 'system':
        return (
          match(event.payload.text) ?? match(event.payload.systemPrompt) ?? matchValue(event.payload.tools, pattern)
        )
      case 'hook':
        return match(event.payload.name) ?? match(event.payload.event) ?? match(event.payload.type)
      case 'compaction':
        // Why: the summary is a separate message. Following summaryEventId would count its text twice.
        return match(event.payload.trigger)
      case 'unknown':
        return match(event.payload.type)
    }
  }
  return { pattern, find }
}
