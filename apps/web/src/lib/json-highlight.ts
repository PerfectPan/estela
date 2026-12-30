export type JsonTokenKind = "key" | "string" | "number" | "boolean" | "null" | "plain";
export type JsonToken = { readonly kind: JsonTokenKind; readonly text: string };

const JSON_RE =
  /("(?:\\.|[^"\\])*")(?=\s*:)|("(?:\\.|[^"\\])*")|\b(true|false)\b|\b(null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

export function isJsonBlock(text: string, maxLen = 256 * 1024): boolean {
  if (!text.length || text.length > maxLen) {
    return false;
  }
  const t = text.trim();
  const [a, b] = [t[0], t.at(-1)];
  if (!((a === "{" && b === "}") || (a === "[" && b === "]"))) {
    return false;
  }
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

export function tokenizeJson(text: string): JsonToken[] {
  const out: JsonToken[] = [];
  let last = 0;
  for (const m of text.matchAll(JSON_RE)) {
    const at = m.index;
    if (at > last) {
      out.push({ kind: "plain", text: text.slice(last, at) });
    }
    const kind: JsonTokenKind = m[1] ? "key" : m[2] ? "string" : m[3] ? "boolean" : m[4] ? "null" : "number";
    out.push({ kind, text: m[0] });
    last = at + m[0].length;
  }
  if (last < text.length) {
    out.push({ kind: "plain", text: text.slice(last) });
  }
  return out;
}
