#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const HELP =
  "Usage:\n  node scripts/format.mjs [--check] [--help]\n\nFormats JS/TS files under apps/, packages/, scripts/, and vite.config.ts via vp fmt.\n";
const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(HELP);
  process.exit(0);
}
const unknown = args.filter((a) => a !== "--check");
if (unknown.length) {
  process.stderr.write(`format: unknown argument ${unknown[0]}\n\n${HELP}`);
  process.exit(2);
}
const [check, root] = [args.includes("--check"), dirname(dirname(fileURLToPath(import.meta.url)))];
const lsArgs = "ls-files -z --cached --others --exclude-standard -- apps packages scripts vite.config.ts knip.ts".split(
  " "
);
const listed = execFileSync("git", lsArgs, { cwd: root, encoding: "utf8" });
const files = [...new Set(listed.split("\0"))]
  .filter((p) => /\.(?:[cm]?[jt]sx?)$/.test(p) && !/(?:^|\/)fixtures\//.test(p) && existsSync(join(root, p)))
  .toSorted((a, b) => a.localeCompare(b));

let bin;
try {
  bin = join(dirname(createRequire(join(root, "apps/cli/package.json")).resolve("vite-plus/package.json")), "bin/vp");
} catch {
  process.stderr.write('format: vite-plus is not installed. Run "pnpm install".\n');
  process.exit(1);
}
const result = spawnSync(process.execPath, [bin, "fmt", check ? "--check" : "--write", ...files], {
  cwd: root,
  stdio: "inherit"
});
if (result.error) {
  throw result.error;
}
if (result.status !== 0 && check) {
  process.stderr.write('format: run "node scripts/format.mjs" to format these files.\n');
}
process.exit(result.status ?? 1);
