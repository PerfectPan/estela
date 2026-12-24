const SHARED_STYLE_ATTR = "data-estela-shared";
const PROPERTY_RULE = /^@property(?:\s|$)/;

export interface SplitStylesheet {
  documentCss: string;
  shadowCss: string;
  propertyCount: number;
}

interface ScanState {
  depth: number;
  parens: number;
  start: number;
  i: number;
}

function skipQuoted(css: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < css.length && css[i] !== quote) {
    i += css[i] === "\\" ? 2 : 1;
  }
  return Math.min(i + 1, css.length);
}

function scanDelimiter(state: ScanState, ch: string | undefined): number | undefined {
  if (ch === "{" || ch === "(") {
    state.depth += 1;
    state.parens += ch === "(" ? 1 : 0;
    state.i += 1;
    return undefined;
  }
  if (ch === "}" || ch === ")") {
    state.depth = Math.max(0, state.depth - 1);
    state.parens = ch === ")" ? Math.max(0, state.parens - 1) : state.parens;
    state.i += 1;
    return ch === "}" && state.depth === 0 && state.parens === 0 ? state.i : undefined;
  }
  state.i += 1;
  return ch === ";" && state.depth === 0 ? state.i : undefined;
}

function scanRuleStep(css: string, state: ScanState): number | undefined {
  const ch = css[state.i];
  if (ch === "/" && css[state.i + 1] === "*") {
    const lead = state.depth === 0 && state.parens === 0 && css.slice(state.start, state.i).trim() === "";
    const end = css.indexOf("*/", state.i + 2);
    state.i = end < 0 ? css.length : end + 2;
    return lead ? state.i : undefined;
  }
  if (ch === "\\") {
    state.i = Math.min(state.i + 2, css.length);
    return undefined;
  }
  if (ch === '"' || ch === "'") {
    state.i = skipQuoted(css, state.i, ch);
    return undefined;
  }
  return scanDelimiter(state, ch);
}

/** @internal */
export function splitTopLevelRules(css: string): string[] {
  const rules: string[] = [];
  const state: ScanState = { depth: 0, parens: 0, start: 0, i: 0 };
  while (state.i < css.length) {
    const end = scanRuleStep(css, state);
    if (end !== undefined) {
      rules.push(css.slice(state.start, end));
      state.start = end;
    }
  }
  if (state.start < css.length) {
    rules.push(css.slice(state.start));
  }
  return rules;
}

export function splitStylesheet(css: string): SplitStylesheet {
  const [doc, shadow]: [string[], string[]] = [[], []];
  for (const rule of splitTopLevelRules(css)) {
    (PROPERTY_RULE.test(rule.trimStart()) ? doc : shadow).push(rule);
  }
  return { documentCss: doc.join(""), shadowCss: shadow.join(""), propertyCount: doc.length };
}

const sharedStyles = new WeakMap<Document, { style: HTMLStyleElement; count: number }>();

export function acquireSharedStyles(doc: Document, css: string): () => void {
  if (!css) {
    return () => {};
  }
  let entry = sharedStyles.get(doc);
  if (!entry) {
    const style = doc.createElement("style");
    style.setAttribute(SHARED_STYLE_ATTR, "");
    style.textContent = css;
    doc.head.append(style);
    sharedStyles.set(doc, (entry = { style, count: 0 }));
  } else if (!entry.style.isConnected) {
    doc.head.append(entry.style);
  }
  entry.count += 1;
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const cur = sharedStyles.get(doc);
    if (cur && cur === entry && --cur.count <= 0) {
      cur.style.remove();
      sharedStyles.delete(doc);
    }
  };
}
