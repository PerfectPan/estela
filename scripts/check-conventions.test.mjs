import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { checkViteConfigPolicy } from "../packages/kernel/node_modules/@perfectpan/lint-config/vite-config-policy/index.js";
import { fmt, lint } from "../packages/kernel/node_modules/@perfectpan/lint-config/vite-plus.js";
import { README_POLICY, VITE_CONFIG_POLICY, checkConventions, checkName } from "./check-conventions.mjs";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

describe("checkName", () => {
  it("accepts kebab-case paths, fixed names, locale tags, and skipped directories", () => {
    const problems = new Set();
    for (const path of [
      "packages/core/src/fold-state.ts",
      "apps/web/src/item.test.tsx",
      "README.md",
      "README.zh-CN.md",
      "docs/guide/getting-started.zh-CN.md",
      "fixtures/sessions/demo/tool_definitions.json",
      ".github/ISSUE_TEMPLATE/bug.yml",
      ".github/pull_request_template.md",
      ".gitlab/merge_request_templates/default.md"
    ]) {
      checkName(path, problems);
    }
    assert.deepEqual([...problems], []);
  });

  it("rejects non-kebab directories, stems, and intermediate suffixes", () => {
    for (const path of [
      "packages/MyCore/src/index.ts",
      "packages/core/src/foldState.ts",
      "packages/core/src/fold_state.ts",
      "docs/guide/getting-started.EN.md"
    ]) {
      const problems = new Set();
      checkName(path, problems);
      assert.equal(problems.size, 1, `expected failure for: ${path}`);
    }
  });
});

describe("VITE_CONFIG_POLICY", () => {
  it("accepts the repository root and sub-package vite.config.ts files", async () => {
    const result = await checkViteConfigPolicy({ root: REPO_ROOT, ...VITE_CONFIG_POLICY });
    assert.deepEqual(result.problems, []);
    assert.ok(result.configs.includes("vite.config.ts"));
    assert.ok(result.configs.includes("packages/kernel/vite.config.ts"));
  });

  it("rejects sub-package lint/fmt blocks and unwaived root overrides", async () => {
    const dir = mkdtempSync(join(tmpdir(), "estela-vite-policy-"));
    try {
      mkdirSync(join(dir, "packages/demo"), { recursive: true });
      writeFileSync(join(dir, "vite.config.ts"), "");
      writeFileSync(join(dir, "packages/demo/vite.config.ts"), "");
      const configs = {
        "vite.config.ts": {
          fmt: { ...fmt },
          lint: {
            ...lint,
            overrides: [
              ...lint.overrides,
              { files: ["**/*.test.{ts,mts,cts,tsx}"], rules: { "no-restricted-globals": "off" } }
            ]
          }
        },
        "packages/demo/vite.config.ts": { test: { environment: "node" } }
      };
      const loadConfig = async (filePath) => configs[relative(dir, filePath).replaceAll("\\", "/")];

      const clean = await checkViteConfigPolicy({ root: dir, ...VITE_CONFIG_POLICY, loadConfig });
      assert.deepEqual(clean.problems, []);

      configs["packages/demo/vite.config.ts"] = { lint: {}, fmt: {} };
      const subPkg = await checkViteConfigPolicy({ root: dir, ...VITE_CONFIG_POLICY, loadConfig });
      assert.ok(subPkg.problems.some((p) => p.includes("packages/demo/vite.config.ts") && p.includes("lint")));
      assert.ok(subPkg.problems.some((p) => p.includes("packages/demo/vite.config.ts") && p.includes("fmt")));

      configs["packages/demo/vite.config.ts"] = { test: { environment: "node" } };
      configs["vite.config.ts"] = {
        fmt: { ...fmt, semi: false },
        lint: { ...lint, rules: { ...lint.rules, complexity: "off" } }
      };
      const drifted = await checkViteConfigPolicy({ root: dir, ...VITE_CONFIG_POLICY, loadConfig });
      assert.ok(drifted.problems.some((p) => p.includes("fmt.semi")));
      assert.ok(drifted.problems.some((p) => p.includes("complexity")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("README policy", () => {
  it("enforces bilingual README policy through checkConventions on the repository", async () => {
    assert.equal(README_POLICY.requireTranslation, true);
    const result = await checkConventions({ root: REPO_ROOT });
    assert.deepEqual(result.problems, []);
  });

  it("rejects missing README.zh-CN.md and disallowed ## Privacy headings through checkConventions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "estela-readme-policy-"));
    try {
      writeFileSync(join(dir, "vite.config.ts"), "");
      const loadConfig = async () => ({
        fmt: { ...fmt },
        lint: {
          ...lint,
          overrides: [
            ...lint.overrides,
            { files: ["**/*.test.{ts,mts,cts,tsx}"], rules: { "no-restricted-globals": "off" } }
          ]
        }
      });

      writeFileSync(join(dir, "README.md"), "# Demo\n\n## Contributing\n\n## License\n");
      const missingZh = await checkConventions({ root: dir, files: ["README.md"], loadConfig });
      assert.ok(missingZh.problems.some((p) => p.includes("README.zh-CN.md: file not found")));

      writeFileSync(join(dir, "README.zh-CN.md"), "# 示例\n\n## 参与贡献\n\n## 许可证\n");
      const clean = await checkConventions({ root: dir, files: ["README.md", "README.zh-CN.md"], loadConfig });
      assert.deepEqual(clean.problems, []);

      writeFileSync(join(dir, "README.md"), "# Demo\n\n## Privacy\n\n## Contributing\n\n## License\n");
      const disallowed = await checkConventions({ root: dir, files: ["README.md", "README.zh-CN.md"], loadConfig });
      assert.ok(disallowed.problems.some((p) => p.includes('disallowed "## Privacy"')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
