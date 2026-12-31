#!/usr/bin/env node
// Tracked-file conventions: kebab-case paths, <= 500 lines per production code file,
// unified root lint/fmt config via @perfectpan/lint-config/vite-config-policy,
// and top-level README section headings via @perfectpan/lint-config/readme-policy.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { checkReadmePolicy } from "../packages/kernel/node_modules/@perfectpan/lint-config/readme-policy/index.js";
import { checkViteConfigPolicy } from "../packages/kernel/node_modules/@perfectpan/lint-config/vite-config-policy/index.js";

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

// Root vite.config.ts is loaded through packages/kernel's copy of @perfectpan/lint-config (see vite.config.ts).
export const VITE_CONFIG_POLICY = {
  configs: {
    "vite.config.ts": {
      fmt: true,
      lint: {
        allowOverrides: [
          {
            files: ["**/*.test.{ts,mts,cts,tsx}"],
            rules: ["no-restricted-globals"],
            reason: "Tests mock browser/Node globals directly."
          }
        ]
      }
    }
  }
};

export const README_POLICY = {
  requireTranslation: true
};

export function checkName(path, problems) {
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

function listTrackedFiles(root) {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((p) => p.length > 0 && existsSync(resolve(root, p)));
}

export async function checkConventions(options = {}) {
  const root = options.root ?? dirname(dirname(fileURLToPath(import.meta.url)));
  const files = options.files ?? listTrackedFiles(root);
  const problems = new Set();
  for (const path of files) {
    checkName(path, problems);
    if (CODE.test(path) && !SKIP_LINES.test(path)) {
      const text = readFileSync(resolve(root, path), "utf8");
      const lines = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
      if (lines > MAX_LINES) {
        problems.add(`${path} has ${lines} lines; the limit for code is ${MAX_LINES}`);
      }
    }
  }
  const viteOptions =
    options.loadConfig === undefined
      ? { root, ...VITE_CONFIG_POLICY }
      : { root, ...VITE_CONFIG_POLICY, loadConfig: options.loadConfig };
  const policy = await checkViteConfigPolicy(viteOptions);
  for (const problem of policy.problems) {
    problems.add(problem);
  }
  const readmePolicy = checkReadmePolicy({ root, ...README_POLICY });
  for (const problem of readmePolicy.problems) {
    problems.add(problem);
  }
  return {
    fileCount: files.length,
    problems: [...problems].toSorted((a, b) => a.localeCompare(b))
  };
}

async function main() {
  const { fileCount, problems } = await checkConventions();
  if (problems.length > 0) {
    console.error("check-conventions: failed");
    problems.forEach((p) => console.error(`  - ${p}`));
    process.exit(1);
  }
  console.log(`check-conventions: ok (${fileCount} files)`);
}

const canonical = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
if (process.argv[1] && canonical(process.argv[1]) === canonical(fileURLToPath(import.meta.url))) {
  await main();
}
