#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HELP =
  "Usage:\n  node scripts/lint-scripts.mjs [--help]\n\nRuns vp lint over scripts/ and root vite.config.ts.\n";
const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(HELP);
  process.exit(0);
}
if (args.length) {
  process.stderr.write(`lint-scripts: unknown argument ${args[0]}\n\n${HELP}`);
  process.exit(2);
}
const root = dirname(dirname(fileURLToPath(import.meta.url)));
let bin;
try {
  bin = join(dirname(createRequire(join(root, "apps/cli/package.json")).resolve("vite-plus/package.json")), "bin/vp");
} catch {
  process.stderr.write('lint-scripts: vite-plus is not installed. Run "pnpm install".\n');
  process.exit(1);
}
const result = spawnSync(process.execPath, [bin, "lint", "scripts", "vite.config.ts"], { cwd: root, stdio: "inherit" });
if (result.error) {
  throw result.error;
}
process.exit(result.status ?? 1);
