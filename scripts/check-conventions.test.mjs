import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkRootViteConfig, checkSubpackageViteConfig } from "./check-conventions.mjs";

describe("checkSubpackageViteConfig", () => {
  it("accepts clean sub-package vite configs including regexes, comments, strings, ternaries, and typed params", () => {
    const problems = new Set();
    const source = `
      import { defineConfig } from 'vite-plus'
      // lint: { rules: {} }
      /* fmt: {} */
      function helper(flag: boolean, fmt: string) {
        const label = flag ? fmt : 'lint: ok'
        return { deps: { alwaysBundle: [/^@rivus\\//] }, label }
      }
      export default defineConfig({
        test: { environment: 'node' },
      })
    `;
    checkSubpackageViteConfig("packages/demo/vite.config.ts", source, problems);
    assert.deepEqual([...problems], []);
  });

  it("rejects lint/fmt blocks in property, quoted, computed, shorthand, post-regex, export, and nested-template positions", () => {
    const cases = [
      `export default defineConfig({ lint: {} })`,
      `export default defineConfig({ fmt: {} })`,
      `export default defineConfig({ 'lint': {} })`,
      `export default defineConfig({ ['fmt']: {} })`,
      `export default defineConfig({ lint, test: {} })`,
      `export default defineConfig({ deps: [/^@rivus\\//], lint: {} })`,
      `export default defineConfig({ external: id => /^@rivus\\//.test(id),\n  lint: {} })`,
      `export const config = { lint: { rules: {} } }`,
      `export function makeConfig() { return { lint: {} } }`,
      `export { helper }\nconst cfg = { lint: { rules: {} } }`,
      "const s = `${`a`}`\nexport default defineConfig({ lint: {} })"
    ];
    for (const source of cases) {
      const problems = new Set();
      checkSubpackageViteConfig("packages/demo/vite.config.ts", source, problems);
      assert.equal(problems.size, 1, `expected failure for: ${source}`);
    }
  });

  it("ignores lint/fmt identifiers inside import/export binding clauses", () => {
    const problems = new Set();
    checkSubpackageViteConfig(
      "packages/demo/vite.config.ts",
      `import { lint, fmt } from './helper'\nimport def, { lint as l } from './other'\nexport { lint }\nexport default { test: {} }`,
      problems
    );
    assert.deepEqual([...problems], []);
  });

  it("rejects importing @perfectpan/lint-config in a sub-package vite config", () => {
    const problems = new Set();
    checkSubpackageViteConfig(
      "packages/demo/vite.config.ts",
      `import { lint } from '@perfectpan/lint-config/vite-plus'\nexport default { test: {} }`,
      problems
    );
    assert.equal(problems.size, 1);
  });
});

describe("checkRootViteConfig", () => {
  const validRoot = `
    import { fmt, lint } from './packages/kernel/node_modules/@perfectpan/lint-config/vite-plus.js'
    export default {
      lint: {
        ...lint,
        rules: { ...lint.rules },
        overrides: [...lint.overrides],
      },
      fmt: {
        ...fmt,
      },
    }
  `;

  it("accepts a valid root vite config spreading lint, lint.rules, lint.overrides, and fmt", () => {
    const problems = new Set();
    checkRootViteConfig(validRoot, problems);
    assert.deepEqual([...problems], []);
  });

  it("rejects dropping ...lint even when ...lint.rules and ...lint.overrides remain", () => {
    const problems = new Set();
    checkRootViteConfig(validRoot.replace("...lint,", ""), problems);
    assert.ok([...problems].some((p) => p.includes("...lint ")));
  });

  it("rejects dropping ...fmt", () => {
    const problems = new Set();
    checkRootViteConfig(validRoot.replace("...fmt,", ""), problems);
    assert.ok([...problems].some((p) => p.includes("...fmt ")));
  });

  it("rejects overriding locked shared rules with or without eslint/ prefix", () => {
    const overrides = [
      `'complexity': 'off'`,
      `'eslint/complexity': 'off'`,
      `complexity: ['error', 30]`,
      `'eslint/max-lines': 'off'`,
      `'max-lines-per-function': 'off'`,
      `'eslint/max-depth': 'off'`,
      `['eslint/complexity']: 'off'`,
      `'react/no-multi-comp': 'off'`,
      `['react/no-multi-comp']: 'warn'`
    ];
    for (const rule of overrides) {
      const problems = new Set();
      checkRootViteConfig(validRoot.replace("...lint.rules", `...lint.rules, ${rule}`), problems);
      assert.equal(problems.size, 1, `expected failure for rule override: ${rule}`);
    }
  });

  it("rejects overriding shared fmt style options", () => {
    const overrides = [
      `semi: false`,
      `singleQuote: true`,
      `jsxSingleQuote: false`,
      `trailingComma: 'all'`,
      `arrowParens: 'avoid'`,
      `printWidth: 100`,
      `tabWidth: 2`,
      `useTabs: false`,
      `quoteProps: 'as-needed'`,
      `bracketSpacing: true`
    ];
    for (const opt of overrides) {
      const problems = new Set();
      checkRootViteConfig(validRoot.replace("...fmt,", `...fmt, ${opt},`), problems);
      assert.equal(problems.size, 1, `expected failure for fmt override: ${opt}`);
    }
  });

  it("rejects overriding locked shared rules in exported helpers or after arrow-function regexes", () => {
    const cases = [
      `export const extra = { complexity: 'off' }\n${validRoot}`,
      validRoot.replace("...lint.rules", `...lint.rules, helper: x => /foo\\//.test(x), complexity: 'off'`)
    ];
    for (const source of cases) {
      const problems = new Set();
      checkRootViteConfig(source, problems);
      assert.equal(problems.size, 1, `expected failure for: ${source}`);
    }
  });
});
