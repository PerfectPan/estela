#!/usr/bin/env node
// Tracked-file conventions: kebab-case paths, <= 500 lines per production code file,
// and unified root lint/fmt config (no sub-package lint/fmt blocks or weakened shared limits).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const MAX_LINES = 500;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FIXED_NAMES = new Set(
  "AGENTS.md CHANGELOG.json CHANGELOG.md CLAUDE.md CONTRIBUTING.md LICENSE README.md README.zh-CN.md SECURITY.md SKILL.md".split(
    " "
  )
);
const SKIP_NAME =
  /^(?:\.github\/(?:ISSUE_TEMPLATE\/|pull_request_template\.md$)|\.gitlab\/merge_request_templates\/|fixtures\/)/;
const LOCALE_SUFFIX = /^[a-z]{2}-[A-Z]{2}$/;
const CODE = /^(?:apps|packages|scripts)\/.*\.(?:[cm]?[jt]sx?|css)$/;
const SKIP_LINES = /(?:(?:^|\/)(?:fixtures|test)\/|\.(?:test|spec|smoke|e2e)\.[cm]?[jt]sx?$|^apps\/e2e\/)/;
const SUBPACKAGE_VITE_CONFIG = /^(?:apps|packages)\/[^/]+\/vite\.config\.[cm]?[jt]s$/;
const LOCKED_RULES = new Set(["complexity", "max-lines", "max-lines-per-function", "max-depth", "react/no-multi-comp"]);
const LOCKED_FMT_KEYS = new Set([
  "semi",
  "singleQuote",
  "jsxSingleQuote",
  "trailingComma",
  "arrowParens",
  "printWidth",
  "tabWidth",
  "useTabs",
  "quoteProps",
  "bracketSpacing",
  "experimentalOperatorPosition",
  "embeddedLanguageFormatting",
  "sortPackageJson"
]);
const REGEX_PREV_KEYWORDS = new Set(["return", "case", "throw", "in", "of", "typeof", "void", "delete", "new"]);
const REGEX_PREV_PUNCTS = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">"
]);
const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[A-Za-z0-9_$]/;

function skipQuoted(source, start, quote) {
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === "\\") {
      i += 2;
      continue;
    }
    if (source[i] === quote) {
      return i + 1;
    }
    i += 1;
  }
  return source.length;
}

function skipTemplate(source, start) {
  let i = start + 1;
  const braceDepths = [];
  while (i < source.length) {
    const ch = source[i];
    if (braceDepths.length === 0) {
      if (ch === "\\") {
        i += 2;
      } else if (ch === "`") {
        return i + 1;
      } else if (ch === "$" && source[i + 1] === "{") {
        braceDepths.push(1);
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipQuoted(source, i, ch);
    } else if (ch === "`") {
      i = skipTemplate(source, i);
    } else if (ch === "{") {
      braceDepths[braceDepths.length - 1] += 1;
      i += 1;
    } else if (ch === "}") {
      braceDepths[braceDepths.length - 1] -= 1;
      if (braceDepths.at(-1) === 0) {
        braceDepths.pop();
      }
      i += 1;
    } else {
      i += 1;
    }
  }
  return source.length;
}

function skipRegex(source, start) {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") {
      inClass = true;
    } else if (ch === "]") {
      inClass = false;
    } else if (ch === "/" && !inClass) {
      i += 1;
      while (i < source.length && /[a-z]/i.test(source[i])) {
        i += 1;
      }
      return i;
    }
    i += 1;
  }
  return source.length;
}

function canStartRegex(prev) {
  if (!prev) {
    return true;
  }
  if (prev.kind === "ident") {
    return REGEX_PREV_KEYWORDS.has(prev.value);
  }
  return prev.kind === "punct" && REGEX_PREV_PUNCTS.has(prev.value);
}

function readSlashToken(source, i, prev) {
  if (source[i + 1] === "/") {
    const nl = source.indexOf("\n", i + 2);
    return { next: nl === -1 ? source.length : nl + 1, token: undefined };
  }
  if (source[i + 1] === "*") {
    const end = source.indexOf("*/", i + 2);
    return { next: end === -1 ? source.length : end + 2, token: undefined };
  }
  if (canStartRegex(prev)) {
    return { next: skipRegex(source, i), token: { kind: "regex", value: "" } };
  }
  return { next: i + 1, token: { kind: "punct", value: "/" } };
}

function tokenizeJs(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/") {
      const res = readSlashToken(source, i, tokens.at(-1));
      if (res.token) {
        tokens.push(res.token);
      }
      i = res.next;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const end = ch === "`" ? skipTemplate(source, i) : skipQuoted(source, i, ch);
      tokens.push({ kind: "string", value: source.slice(i + 1, end - 1) });
      i = end;
      continue;
    }
    if (source.startsWith("...", i)) {
      tokens.push({ kind: "spread", value: "..." });
      i += 3;
      continue;
    }
    if (IDENT_START.test(ch)) {
      let end = i + 1;
      while (end < source.length && IDENT_PART.test(source[end])) {
        end += 1;
      }
      tokens.push({ kind: "ident", value: source.slice(i, end) });
      i = end;
      continue;
    }
    tokens.push({ kind: "punct", value: ch });
    i += 1;
  }
  return tokens;
}

function isPunct(token, value) {
  return token?.kind === "punct" && token.value === value;
}

function keyAt(tokens, index) {
  const cur = tokens[index];
  const next = tokens[index + 1];
  if ((cur.kind === "ident" || cur.kind === "string") && isPunct(next, ":")) {
    return cur.value;
  }
  if (cur.kind === "ident" && (isPunct(next, ",") || isPunct(next, "}"))) {
    return cur.value;
  }
  const s = tokens[index + 1];
  if (isPunct(cur, "[") && s?.kind === "string" && isPunct(tokens[index + 2], "]") && isPunct(tokens[index + 3], ":")) {
    return s.value;
  }
  return undefined;
}

const OPEN_BRACKETS = new Set(["{", "(", "["]);
const CLOSE_BRACKETS = new Set(["}", ")", "]"]);

function isIdent(token, value) {
  return token?.kind === "ident" && token.value === value;
}

function isImportExportClause(tokens, index) {
  const prev = tokens[index - 1];
  if (isIdent(prev, "import") || isIdent(prev, "export")) {
    return true;
  }
  const prev2 = tokens[index - 2];
  if (isIdent(prev, "type") && (isIdent(prev2, "import") || isIdent(prev2, "export"))) {
    return true;
  }
  return isPunct(prev, ",") && prev2?.kind === "ident" && isIdent(tokens[index - 3], "import");
}

function objectKeys(tokens) {
  const keys = [];
  const stack = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const prev = tokens[i - 1];
    if (stack.at(-1) === "{" && (isPunct(prev, "{") || isPunct(prev, ","))) {
      const name = keyAt(tokens, i);
      if (name !== undefined) {
        keys.push(name);
      }
    }
    if (t.kind === "punct" && OPEN_BRACKETS.has(t.value)) {
      const isClause = t.value === "{" && stack.length === 0 && isImportExportClause(tokens, i);
      stack.push(isClause ? "clause" : t.value);
    } else if (t.kind === "punct" && CLOSE_BRACKETS.has(t.value)) {
      stack.pop();
    }
  }
  return keys;
}

function hasSpread(tokens, path) {
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].kind !== "spread") {
      continue;
    }
    let pos = i + 1;
    let matched = true;
    for (let j = 0; j < path.length; j += 1) {
      if (j > 0) {
        if (tokens[pos]?.kind !== "punct" || tokens[pos].value !== ".") {
          matched = false;
          break;
        }
        pos += 1;
      }
      if (tokens[pos]?.kind !== "ident" || tokens[pos].value !== path[j]) {
        matched = false;
        break;
      }
      pos += 1;
    }
    const after = tokens[pos];
    if (matched && after?.kind === "punct" && (after.value === "," || after.value === "}" || after.value === "]")) {
      return true;
    }
  }
  return false;
}

export function checkSubpackageViteConfig(path, text, problems) {
  const tokens = tokenizeJs(text);
  if (tokens.some((t) => t.kind === "string" && t.value.includes("@perfectpan/lint-config"))) {
    problems.add(`${path} must not import @perfectpan/lint-config; lint and fmt belong only in root vite.config.ts`);
  }
  for (const key of objectKeys(tokens)) {
    if (key === "lint" || key === "fmt") {
      problems.add(`${path} must not define a "${key}" block; workspace packages inherit root vite.config.ts`);
    }
  }
}

export function checkRootViteConfig(text, problems) {
  const tokens = tokenizeJs(text);
  if (!tokens.some((t) => t.kind === "string" && t.value.includes("@perfectpan/lint-config/vite-plus.js"))) {
    problems.add("vite.config.ts must import lint and fmt from @perfectpan/lint-config/vite-plus.js");
  }
  const requiredSpreads = [["lint"], ["lint", "rules"], ["lint", "overrides"], ["fmt"]];
  for (const spread of requiredSpreads) {
    if (!hasSpread(tokens, spread)) {
      problems.add(`vite.config.ts must spread ...${spread.join(".")} from @perfectpan/lint-config`);
    }
  }
  for (const key of objectKeys(tokens)) {
    const normalized = key.startsWith("eslint/") ? key.slice("eslint/".length) : key;
    if (LOCKED_RULES.has(normalized)) {
      problems.add(`vite.config.ts must not override shared lint rule "${key}"`);
    }
    if (LOCKED_FMT_KEYS.has(key)) {
      problems.add(`vite.config.ts must not override shared fmt option "${key}"`);
    }
  }
}

function checkName(path, problems) {
  if (SKIP_NAME.test(path)) {
    return;
  }
  const parts = path.split("/");
  parts.forEach((part, i) => {
    const isFile = i === parts.length - 1;
    if (isFile && FIXED_NAMES.has(part)) {
      return;
    }
    const bare = part.startsWith(".") ? part.slice(1) : part;
    if (!isFile) {
      if (!KEBAB.test(bare)) {
        problems.add(`directory "${part}" in ${path} is not kebab-case`);
      }
      return;
    }
    const [stem, ...suffixes] = bare.split(".");
    if (!KEBAB.test(stem) || suffixes.slice(0, -1).some((s) => !KEBAB.test(s) && !LOCALE_SUFFIX.test(s))) {
      problems.add(`file "${part}" in ${path} is not kebab-case`);
    }
  });
}

function main() {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((p) => p.length > 0 && existsSync(p));
  const problems = new Set();
  for (const path of files) {
    checkName(path, problems);
    const checkLines = CODE.test(path) && !SKIP_LINES.test(path);
    const checkVite = SUBPACKAGE_VITE_CONFIG.test(path);
    if (checkLines || checkVite) {
      const text = readFileSync(path, "utf8");
      if (checkLines) {
        const lines = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
        if (lines > MAX_LINES) {
          problems.add(`${path} has ${lines} lines; the limit for code is ${MAX_LINES}`);
        }
      }
      if (checkVite) {
        checkSubpackageViteConfig(path, text, problems);
      }
    }
  }
  if (!existsSync("vite.config.ts")) {
    problems.add("vite.config.ts is missing at the repository root");
  } else {
    checkRootViteConfig(readFileSync("vite.config.ts", "utf8"), problems);
  }
  if (problems.size) {
    console.error("check-conventions: failed");
    [...problems].toSorted((a, b) => a.localeCompare(b)).forEach((p) => console.error(`  - ${p}`));
    process.exit(1);
  }
  console.log(`check-conventions: ok (${files.length} files)`);
}

const canonical = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
if (process.argv[1] && canonical(process.argv[1]) === canonical(fileURLToPath(import.meta.url))) {
  main();
}
