#!/usr/bin/env node
// Generates dist/client/sitemap.xml, robots.txt, and llms.txt from prerendered HTML.
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ORIGIN = "https://estela.run";
const EXPECTED_CANONICAL_COUNT = 15;
const GUIDE_ORDER = [
  "guide/",
  "guide/getting-started/",
  "guide/concepts/",
  "guide/workspace/",
  "guide/supported-agents/",
  "guide/exports/",
  "guide/mcp/",
  "guide/dsh-plugin/",
  "guide/dim-plugin/",
  "guide/privacy/",
  "guide/troubleshooting/"
];
const REFERENCE_ORDER = ["reference/public-interface/", "reference/mcp-tools/", "reference/export-formats/"];
const SUMMARY_LINES = [
  "Estela reads local coding-agent session logs without modifying them, listens on localhost by default, and sends no telemetry.",
  "Run `npx @rivus/estela` to browse sessions across 18 supported agents, inspect per-request context and compaction boundaries, and track token usage and list prices.",
  "Export redacted single-file HTML reports, ATIF v1.8 trajectories, and OTLP/JSON traces, or connect agents through 10 read-only stdio MCP tools."
];

const normalizeBase = (raw) => {
  const trimmed = (raw ?? "/").replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? "/" : `/${trimmed}/`;
};

const decodeEntities = (text) =>
  text
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

const escapeXml = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

function readAttr(tag, name) {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i").exec(tag);
  return m ? decodeEntities(m[1]).trim() : "";
}

function readPageMeta(html, relFile) {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const rawTitle = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim() : "";
  const title = rawTitle.replace(/\s·\sEstela$/, "").trim();
  let description = "";
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (readAttr(tag, "name").toLowerCase() === "description") {
      description = readAttr(tag, "content");
      break;
    }
  }
  if (!title || !description) {
    throw new Error(`write-seo-files: missing title or description in ${relFile}`);
  }
  return { title, description };
}

function orderDocs(entries, order) {
  const rank = new Map(order.map((key, idx) => [key, idx]));
  return [...entries].sort((a, b) => {
    const [ra, rb] = [rank.get(a.key), rank.get(b.key)];
    if (ra !== undefined && rb !== undefined) {
      return ra - rb;
    }
    if (ra !== undefined) {
      return -1;
    }
    if (rb !== undefined) {
      return 1;
    }
    return a.key.localeCompare(b.key);
  });
}

function buildSitemapXml(urls) {
  const items = urls.map((url) => `  <url>\n    <loc>${escapeXml(url)}</loc>\n  </url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</urlset>\n`;
}

function buildRobotsTxt(sitemapUrl) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${sitemapUrl}\n`;
}

function buildLlmsTxt({ landingDescription, guides, references }) {
  const fmt = (entry) => `- [${entry.title}](${entry.url}): ${entry.description}`;
  return [
    "# Estela",
    "",
    `> ${landingDescription}`,
    "",
    ...SUMMARY_LINES,
    "",
    "## Guide",
    "",
    ...guides.map(fmt),
    "",
    "## Reference",
    "",
    ...references.map(fmt),
    "",
    "## Project",
    "",
    "- [GitHub repository](https://github.com/PerfectPan/estela): Source code, issue tracker, and GPL-3.0-only license.",
    "- [npm package](https://www.npmjs.com/package/@rivus/estela): Published CLI (`npx @rivus/estela`).",
    ""
  ].join("\n");
}

export function writeSeoFiles({
  distDir,
  siteOrigin = DEFAULT_ORIGIN,
  siteBase = process.env.ESTELA_SITE_BASE ?? "/"
}) {
  const base = normalizeBase(siteBase);
  const rootUrl = `${siteOrigin.replace(/\/+$/, "")}${base}`;
  const landingFile = path.join(distDir, "index.html");
  if (!existsSync(landingFile)) {
    throw new Error(`write-seo-files: ${landingFile} missing; run build first`);
  }
  if (!existsSync(path.join(distDir, "docs/guide/index.html"))) {
    throw new Error("write-seo-files: docs/guide/index.html missing");
  }
  const allDocsHtml = globSync("docs/**/index.html", { cwd: distDir })
    .map((f) => f.replaceAll("\\", "/"))
    .sort();
  const forbidden = allDocsHtml.filter(
    (f) => f !== "docs/index.html" && !/^docs\/(?:guide|reference)\/.*index\.html$/.test(f)
  );
  if (forbidden.length > 0) {
    throw new Error(`write-seo-files: unexpected maintainer docs in output: ${forbidden.join(", ")}`);
  }
  const canonicalDocFiles = allDocsHtml.filter((f) => /^docs\/(?:guide|reference)\/.*index\.html$/.test(f));
  const canonicalEntries = canonicalDocFiles.map((relFile) => {
    const relPath = relFile.slice(0, -"index.html".length);
    const key = relPath.slice("docs/".length);
    const meta = readPageMeta(readFileSync(path.join(distDir, relFile), "utf8"), relFile);
    return { key, url: `${rootUrl}${relPath}`, ...meta };
  });
  const guides = orderDocs(
    canonicalEntries.filter((e) => e.key.startsWith("guide/")),
    GUIDE_ORDER
  );
  const references = orderDocs(
    canonicalEntries.filter((e) => e.key.startsWith("reference/")),
    REFERENCE_ORDER
  );
  const orderedDocs = [...guides, ...references];
  const allUrls = [rootUrl, ...orderedDocs.map((e) => e.url)];
  if (allUrls.length !== EXPECTED_CANONICAL_COUNT) {
    throw new Error(
      `write-seo-files: expected ${EXPECTED_CANONICAL_COUNT} canonical URLs, got ${allUrls.length}: ${allUrls.join(", ")}`
    );
  }
  const landingMeta = readPageMeta(readFileSync(landingFile, "utf8"), "index.html");
  writeFileSync(path.join(distDir, "sitemap.xml"), buildSitemapXml(allUrls), "utf8");
  writeFileSync(path.join(distDir, "robots.txt"), buildRobotsTxt(`${rootUrl}sitemap.xml`), "utf8");
  writeFileSync(
    path.join(distDir, "llms.txt"),
    buildLlmsTxt({ landingDescription: landingMeta.description, guides, references }),
    "utf8"
  );
  return { urls: allUrls, guides, references };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const siteRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const result = writeSeoFiles({ distDir: path.join(siteRoot, "dist/client") });
  console.log(`seo files written (${result.urls.length} canonical URLs)`);
}
