import type { TraceEvent } from "../schema/index.ts";
import { isPlainObject, isPrimitive } from "es-toolkit/predicate";
import { escapeRegExp } from "es-toolkit/string";

function matchValue(value: unknown, pattern: RegExp): string | undefined {
  if (isPrimitive(value)) {
    const text = value == null ? undefined : String(value);
    return text !== undefined && pattern.test(text) ? text : undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = matchValue(item, pattern);
      if (found !== undefined) {
        return found;
      }
    }
  } else if (isPlainObject(value)) {
    for (const [k, item] of Object.entries(value)) {
      const found = pattern.test(k) ? k : matchValue(item, pattern);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

export function eventMatcher(query: string) {
  if (!query.trim()) {
    return undefined;
  }
  const pattern = new RegExp(escapeRegExp(query), "iu");
  const m = (text: string | undefined) => (text && pattern.test(text) ? text : undefined);
  const find = (e: TraceEvent): string | undefined => {
    switch (e.kind) {
      case "user":
      case "assistant":
        return m(e.payload.text);
      case "reasoning":
        return e.payload.redacted ? undefined : m(e.payload.text);
      case "tool_call":
        return m(e.payload.name) ?? m(e.payload.title) ?? matchValue(e.payload.args, pattern);
      case "tool_result":
        return matchValue(e.payload.output, pattern);
      case "request":
        return m(e.payload.model) ?? m(e.payload.finishReason);
      case "system":
        return m(e.payload.text) ?? m(e.payload.systemPrompt) ?? matchValue(e.payload.tools, pattern);
      case "hook":
        return m(e.payload.name) ?? m(e.payload.event) ?? m(e.payload.type);
      case "compaction":
        // Why: the summary is a separate message. Following summaryEventId would count its text twice.
        return m(e.payload.trigger);
      case "unknown":
        return m(e.payload.type);
    }
  };
  return { pattern, find };
}
