import { redactText } from "@rivus/agent-kit/redact";
import { homedir as homeDir } from "node:os";
import { isPlainObject } from "es-toolkit/predicate";

export type Redactor = (text: string) => string;
export type HomeRedaction = { value: <T>(value: T) => T; text: Redactor; homes: readonly string[] };

function freeKey(shown: string, taken: Set<string>, next: Map<string, number>): string {
  let key = shown;
  if (taken.has(key)) {
    let suffix = next.get(shown) ?? 2;
    while (taken.has(key)) {
      key = `${shown}#${suffix++}`;
    }
    next.set(shown, suffix);
  }
  taken.add(key);
  return key;
}

/** Applies `text` to every string and object key, disambiguating colliding redacted keys with `#2`, `#3`, …. */
function everyString<T>(value: T, text: Redactor): T;
function everyString(value: unknown, text: Redactor): unknown {
  // The walk changes strings only, so the value keeps its type; Object.fromEntries keeps `__proto__` as an own key.
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") {
      return text(item);
    }
    if (Array.isArray(item)) {
      return item.map(walk);
    }
    if (isPlainObject(item)) {
      const taken = new Set<string>();
      const next = new Map<string, number>();
      return Object.fromEntries(Object.entries(item).map(([k, v]) => [freeKey(text(k), taken, next), walk(v)]));
    }
    return item;
  };
  return walk(value);
}

/** Redacts every home in `homes` (longest first so nested homes replace before parents), one whole-value pass per home. */
export function homeRedaction(...homes: readonly string[]): HomeRedaction {
  const unique = [...new Set(homes)].toSorted((a, b) => b.length - a.length);
  return {
    value: <T>(value: T): T =>
      unique.reduce((passed, home) => everyString(passed, (t) => redactText(t, { home })), value),
    text: (text) => unique.reduce((passed, home) => redactText(passed, { home }), text),
    homes: unique
  };
}

export const serverRedaction = (home: string): HomeRedaction => homeRedaction(home, homeDir());
