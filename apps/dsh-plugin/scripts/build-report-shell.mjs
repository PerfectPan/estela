import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { REPORT_DATA_PLACEHOLDER, reportCspMeta, scriptSafe } from "../../../packages/core/src/report/html.ts";
import { isDirectEntry, pluginDir, runWebBuild, webSrc } from "./strip-fonts.mjs";

if (!isDirectEntry(import.meta.url)) {
  throw new Error("build-report-shell.mjs must be run directly as a Node script");
}

const CSP_META = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i;
const ENTRY_SCRIPT = /<script\s+type="module"\s+src="\.\/main\.tsx"><\/script>/;
const outFile = join(pluginDir, "dist/report-shell.html");

const outputs = await runWebBuild(
  "build-report-shell",
  { cssCodeSplit: false },
  { input: join(pluginDir, "src/report-shell/main.ts"), output: { format: "es", codeSplitting: false } }
);
const chunks = outputs.filter((item) => item.type === "chunk");
const cssAssets = outputs.filter((item) => item.type === "asset" && item.fileName.endsWith(".css"));
const fontAssets = outputs.filter((item) => item.type === "asset" && /\.woff2?$/i.test(item.fileName));
if (chunks.length !== 1) {
  throw new Error(`build-report-shell: expected 1 JS chunk, got ${chunks.length}`);
}
if (cssAssets.length !== 1) {
  throw new Error(`build-report-shell: expected 1 CSS asset, got ${cssAssets.length}`);
}
if (fontAssets.length > 0) {
  throw new Error(`build-report-shell: unexpected font assets (${fontAssets.map((a) => a.fileName).join(", ")})`);
}

const rawCss =
  typeof cssAssets[0].source === "string" ? cssAssets[0].source : Buffer.from(cssAssets[0].source).toString("utf8");
const inlinedScript = scriptSafe(chunks[0].code);
const inlinedCss = scriptSafe(rawCss);
const csp = reportCspMeta(createHash("sha256").update(inlinedScript, "utf8").digest("base64"));

const rawHtml = await readFile(join(webSrc, "index.html"), "utf8");
if (!CSP_META.test(rawHtml) || !ENTRY_SCRIPT.test(rawHtml)) {
  throw new Error("build-report-shell: apps/web/src/index.html is missing the expected CSP meta or entry script");
}
// Replacer functions avoid `$` interpolation in inlined code/styles.
const html = rawHtml
  .replace(/<base\b[^>]*>\s*/i, "")
  .replace(CSP_META, () => csp)
  .replace(/<\/head>/i, () => `    <style>${inlinedCss}</style>\n  </head>`)
  .replace(ENTRY_SCRIPT, () => `${REPORT_DATA_PLACEHOLDER}\n    <script type="module">${inlinedScript}</script>`);

await mkdir(dirname(outFile), { recursive: true });
await writeFile(outFile, html, "utf8");
