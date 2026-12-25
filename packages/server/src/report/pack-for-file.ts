import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { jsonSafe, REPORT_ELEMENT_ID, reportCspMeta, scriptSafe, type ReportTrace } from "@rivus/estela-core";

/** Inlines `woff2` fonts as data URIs and strips `woff` fallbacks. */
async function inlineFonts(css: string, assets: string): Promise<string> {
  let out = css.replaceAll(/,\s*url\(\.\/[^)]+\.woff\)\s*format\("woff"\)/g, "");
  for (const name of new Set([...out.matchAll(/url\(\.\/([^)]+\.woff2)\)/g)].map((m) => m[1]!))) {
    const data = (await readFile(join(assets, name))).toString("base64");
    out = out.replaceAll(`url(./${name})`, `url(data:font/woff2;base64,${data})`);
  }
  return out;
}

/** Packs the built SPA and `report` into one self-contained `file://` HTML string with a SHA-256 CSP. */
export async function packReportHtml(clientAssets: string, report: ReportTrace): Promise<string> {
  const assets = join(clientAssets, "assets");
  let html = await readFile(join(clientAssets, "index.html"), "utf8");
  const script = /<script type="module" crossorigin src="\.\/assets\/([^"]+\.js)"><\/script>/.exec(html);
  const style = /<link rel="stylesheet" crossorigin href="\.\/assets\/([^"]+\.css)">/.exec(html);
  if (!script || !style) {
    throw new Error("the web build has no module script or stylesheet in index.html");
  }
  // Only the entry is inlined; any other script would be dropped and fail to load from disk.
  const extra = (await readdir(assets)).filter((name) => name.endsWith(".js") && name !== script[1]);
  if (extra.length > 0) {
    throw new Error(`the web build has scripts besides its entry (${extra.join(", ")}); build it as one chunk`);
  }
  const inlinedScript = scriptSafe(await readFile(join(assets, script[1]!), "utf8"));
  const css = await inlineFonts(await readFile(join(assets, style[1]!), "utf8"), assets);
  const reportCsp = reportCspMeta(createHash("sha256").update(inlinedScript, "utf8").digest("base64"));
  const data = `<script type="application/json" id="${REPORT_ELEMENT_ID}">${jsonSafe(report)}</script>`;
  // Replacer functions: `$` in the inlined text must not be read as a replacement pattern.
  html = html
    .replace(/<base\b[^>]*>\s*/i, "")
    .replace(style[0], () => `<style>${scriptSafe(css)}</style>`)
    .replace(script[0], () => `${data}\n    <script type="module">${inlinedScript}</script>`);
  const cspMeta = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i;
  if (cspMeta.test(html)) {
    return html.replace(cspMeta, () => reportCsp);
  }
  return /<head\b[^>]*>/i.test(html)
    ? html.replace(/<head\b[^>]*>/i, (match) => `${match}\n    ${reportCsp}`)
    : `${reportCsp}\n${html}`;
}
