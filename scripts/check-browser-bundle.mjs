#!/usr/bin/env node
// Bundle kernel and core for the browser, keeping node:* and devframe out.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  process.stdout.write(
    'Usage:\n  node scripts/check-browser-bundle.mjs [--help]\n\nBundles kernel and core for platform "browser"; fails on external imports or warnings.\n'
  );
  process.exit(0);
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const vpDir = dirname(
  createRequire(new URL("../apps/cli/package.json", import.meta.url)).resolve("vite-plus/package.json")
);
const vpExports = JSON.parse(readFileSync(join(vpDir, "package.json"), "utf8")).exports;
const { build } = await import(pathToFileURL(join(vpDir, vpExports["./pack"].import)).href);

const outDir = await mkdtemp(join(tmpdir(), "estela-browser-"));
try {
  await build({
    config: false,
    cwd: root,
    entry: { kernel: "packages/kernel/src/index.ts", core: "packages/core/src/index.ts" },
    format: "esm",
    platform: "browser",
    target: "es2022",
    outDir,
    dts: false,
    report: false,
    logLevel: "warn",
    failOnWarn: true,
    deps: { neverBundle: [/^devframe($|\/)/], onlyImport: [] }
  });
  console.log(`check-browser-bundle: ok (${outDir})`);
} catch (error) {
  console.error(
    `check-browser-bundle: failed\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}`
  );
  process.exitCode = 1;
} finally {
  await rm(outDir, { recursive: true, force: true });
}
