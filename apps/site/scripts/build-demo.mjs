#!/usr/bin/env node
// Builds dist/client/demo/index.html from the CLI's bundled demo trace after `vp build`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const siteRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cliRoot = dirname(createRequire(join(siteRoot, "package.json")).resolve("@rivus/estela/package.json"));
const [bin, fixture, outDir] = [
  join(cliRoot, "dist/bin.mjs"),
  join(cliRoot, "dist/fixtures/demo.trace.json"),
  join(siteRoot, "dist/client/demo")
];
if (!existsSync(bin) || !existsSync(fixture)) {
  process.stderr.write(
    `build-demo: ${bin} or ${fixture} missing. Run: pnpm --filter '@rivus/estela-site...' run build\n`
  );
  process.exit(1);
}
execFileSync(process.execPath, [bin, "build", fixture, "--out-dir", outDir], { stdio: "inherit" });
const indexPath = join(outDir, "index.html");
if (!existsSync(indexPath)) {
  process.stderr.write(`build-demo: the CLI wrote no ${indexPath}\n`);
  process.exit(1);
}
const html = readFileSync(indexPath, "utf8");
if (!html.includes("<head>")) {
  process.stderr.write(`build-demo: ${indexPath} is missing <head>\n`);
  process.exit(1);
}
const robotsMeta = '<meta name="robots" content="noindex" />';
if (!html.includes(robotsMeta)) {
  // Adding <meta> in <head> keeps inline <script> bytes and reportCspMeta's SHA-256 hash untouched.
  writeFileSync(indexPath, html.replace("<head>", `<head>${robotsMeta}`), "utf8");
}
