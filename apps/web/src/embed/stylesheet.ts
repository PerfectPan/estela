const SHARED_STYLE_ATTR = 'data-estela-shared'
const PROPERTY_RULE = /^@property(?:\s|$)/

export interface SplitStylesheet {
  documentCss: string
  shadowCss: string
  propertyCount: number
}

/** @internal */
export function splitTopLevelRules(css: string): string[] {
  const rules: string[] = []
  let [depth, parens, start, i] = [0, 0, 0, 0]
  const push = (end: number) => {
    rules.push(css.slice(start, end))
    start = end
  }
  while (i < css.length) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const lead = depth === 0 && parens === 0 && css.slice(start, i).trim() === ''
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 2
      if (lead) {
        push(i)
      }
    } else if (ch === '\\') {
      i = Math.min(i + 2, css.length)
    } else if (ch === '"' || ch === "'") {
      for (i += 1; i < css.length && css[i] !== ch; i += css[i] === '\\' ? 2 : 1) {}
      i = Math.min(i + 1, css.length)
    } else if (ch === '{' || ch === '(') {
      depth += 1
      parens += ch === '(' ? 1 : 0
      i += 1
    } else if (ch === '}' || ch === ')') {
      depth = Math.max(0, depth - 1)
      parens = ch === ')' ? Math.max(0, parens - 1) : parens
      i += 1
      if (ch === '}' && depth === 0 && parens === 0) {
        push(i)
      }
    } else if (ch === ';' && depth === 0) {
      push(++i)
    } else {
      i += 1
    }
  }
  if (start < css.length) {
    rules.push(css.slice(start))
  }
  return rules
}

export function splitStylesheet(css: string): SplitStylesheet {
  const [doc, shadow]: [string[], string[]] = [[], []]
  for (const rule of splitTopLevelRules(css)) {
    ;(PROPERTY_RULE.test(rule.trimStart()) ? doc : shadow).push(rule)
  }
  return { documentCss: doc.join(''), shadowCss: shadow.join(''), propertyCount: doc.length }
}

const sharedStyles = new WeakMap<Document, { style: HTMLStyleElement; count: number }>()

export function acquireSharedStyles(doc: Document, css: string): () => void {
  if (!css) {
    return () => {}
  }
  let entry = sharedStyles.get(doc)
  if (!entry) {
    const style = doc.createElement('style')
    style.setAttribute(SHARED_STYLE_ATTR, '')
    style.textContent = css
    doc.head.append(style)
    sharedStyles.set(doc, (entry = { style, count: 0 }))
  } else if (!entry.style.isConnected) {
    doc.head.append(entry.style)
  }
  entry.count += 1
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    const cur = sharedStyles.get(doc)
    if (cur && cur === entry && --cur.count <= 0) {
      cur.style.remove()
      sharedStyles.delete(doc)
    }
  }
}
