import { createHash } from "node:crypto";
import { realpathSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { REPORT_DATA_PLACEHOLDER, reportCspMeta, scriptSafe } from "../packages/core/src/report/html.ts";

const FONTSOURCE_IMPORT = /^\s*@import\s+["']@fontsource\/[^"']+["']\s*;\s*$/gm;
const EMBED_SOURCE_EXCLUSIONS = '@source not "./browser";\n@source not "./comparison";\n';
const CSP_META = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i;
const ENTRY_SCRIPT = /<script\s+type="module"\s+src="\.\/main\.tsx"><\/script>/;

const webDir = fileURLToPath(new URL("../apps/web", import.meta.url));
export const webSrc = join(webDir, "src");

async function importFromWeb(pkg) {
  const pkgDir = join(webDir, "node_modules", pkg);
  const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
  const dot = manifest.exports?.["."];
  const entry = (typeof dot === "string" ? dot : (dot?.import ?? dot?.default)) ?? manifest.module ?? manifest.main;
  if (!entry) {
    throw new Error(`plugin-web-build: cannot resolve ESM entry for ${pkg} in ${webDir}`);
  }
  return import(pathToFileURL(join(pkgDir, entry)).href);
}

/** Strips `@fontsource/*` imports from `apps/web/src/styles.css` so plugin builds ship no webfonts. */
export function stripEmbedFonts() {
  return {
    name: "estela-plugin-embed-no-fonts",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?", 1)[0]?.replaceAll("\\", "/");
      return file?.endsWith("/styles.css")
        ? `${EMBED_SOURCE_EXCLUSIONS}${code.replace(FONTSOURCE_IMPORT, "")}`
        : undefined;
    }
  };
}

export function isDirectEntry(metaUrl) {
  const invoked = process.argv[1];
  return Boolean(invoked) && realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(invoked));
}

export async function runWebBuild(label, buildOpts, rolldownOpts, extraPlugins = []) {
  const [{ default: tailwindcss }, { default: solid }, { build }] = await Promise.all([
    importFromWeb("@tailwindcss/vite"),
    importFromWeb("vite-plugin-solid"),
    importFromWeb("vite-plus")
  ]);
  const result = await build({
    configFile: false,
    root: webSrc,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [...extraPlugins, stripEmbedFonts(), solid(), tailwindcss()],
    resolve: { alias: { "@": webSrc } },
    build: {
      write: false,
      emptyOutDir: false,
      minify: true,
      ...buildOpts,
      rolldownOptions: {
        checks: { bundlerTimings: false },
        onwarn(warning) {
          throw new Error(`${label}: ${warning.message}`);
        },
        ...rolldownOpts
      }
    }
  });
  return (Array.isArray(result) ? result : [result]).flatMap((entry) => ("output" in entry ? entry.output : []));
}

const VIRTUAL_REPORT_ENTRY = "\0estela-plugin-report-entry";

export async function buildPluginReportShell({ pluginDir, entryRelPath, label }) {
  const outFile = join(pluginDir, "dist/report-shell.html");
  const entry = entryRelPath ? join(pluginDir, entryRelPath) : VIRTUAL_REPORT_ENTRY;
  const extraPlugins = entryRelPath
    ? []
    : [
        {
          name: "estela-plugin-report-entry",
          resolveId: (id) => (id === VIRTUAL_REPORT_ENTRY ? id : null),
          load: (id) =>
            id === VIRTUAL_REPORT_ENTRY
              ? 'import { mountReport } from "@/shell/mount-report.tsx"; mountReport();'
              : null
        }
      ];
  const outputs = await runWebBuild(
    label,
    { cssCodeSplit: false },
    { input: entry, output: { format: "es", codeSplitting: false } },
    extraPlugins
  );
  const chunks = outputs.filter((item) => item.type === "chunk");
  const cssAssets = outputs.filter((item) => item.type === "asset" && item.fileName.endsWith(".css"));
  const fontAssets = outputs.filter((item) => item.type === "asset" && /\.woff2?$/i.test(item.fileName));
  if (chunks.length !== 1) {
    throw new Error(`${label}: expected 1 JS chunk, got ${chunks.length}`);
  }
  if (cssAssets.length !== 1) {
    throw new Error(`${label}: expected 1 CSS asset, got ${cssAssets.length}`);
  }
  if (fontAssets.length > 0) {
    throw new Error(`${label}: unexpected font assets (${fontAssets.map((a) => a.fileName).join(", ")})`);
  }

  const rawCss =
    typeof cssAssets[0].source === "string" ? cssAssets[0].source : Buffer.from(cssAssets[0].source).toString("utf8");
  const inlinedScript = scriptSafe(chunks[0].code);
  const inlinedCss = scriptSafe(rawCss);
  const csp = reportCspMeta(createHash("sha256").update(inlinedScript, "utf8").digest("base64"));

  const rawHtml = await readFile(join(webSrc, "index.html"), "utf8");
  if (!CSP_META.test(rawHtml) || !ENTRY_SCRIPT.test(rawHtml)) {
    throw new Error(`${label}: apps/web/src/index.html is missing the expected CSP meta or entry script`);
  }
  // Replacer functions avoid `$` interpolation in inlined code/styles.
  const html = rawHtml
    .replace(/<base\b[^>]*>\s*/i, "")
    .replace(CSP_META, () => csp)
    .replace(/<\/head>/i, () => `    <style>${inlinedCss}</style>\n  </head>`)
    .replace(ENTRY_SCRIPT, () => `${REPORT_DATA_PLACEHOLDER}\n    <script type="module">${inlinedScript}</script>`);

  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, html, "utf8");
}
