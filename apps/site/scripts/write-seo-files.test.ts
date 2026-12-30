import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { writeSeoFiles } from "./write-seo-files.mjs";

const CANONICAL_DOCS = [
  ["docs/guide/index.html", "User guide", "Guide overview."],
  ["docs/guide/getting-started/index.html", "Getting started", "Start Estela."],
  ["docs/guide/concepts/index.html", "Concepts", "Core terms."],
  ["docs/guide/workspace/index.html", "Workspace", "Navigate views."],
  ["docs/guide/supported-agents/index.html", "Supported agents", "Paths &amp; limits."],
  ["docs/guide/exports/index.html", "Exports", "HTML, ATIF, and OTLP."],
  ["docs/guide/mcp/index.html", "MCP", "Configure stdio MCP."],
  ["docs/guide/dsh-plugin/index.html", "dsh plugin", "Embed in dsh."],
  ["docs/guide/dim-plugin/index.html", "Dim plugin", "Embed in Dim."],
  ["docs/guide/privacy/index.html", "Privacy and redaction", "Local storage rules."],
  ["docs/guide/troubleshooting/index.html", "Troubleshooting", "Fix common issues."],
  ["docs/reference/public-interface/index.html", "Public interface", "Flags and exit codes."],
  ["docs/reference/mcp-tools/index.html", "MCP tools", "Schemas and fields."],
  ["docs/reference/export-formats/index.html", "Export formats", "ATIF and OTLP maps."]
] as const;

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

function createFixtureDist() {
  const dir = mkdtempSync(path.join(tmpdir(), "estela-seo-test-"));
  dirs.push(dir);
  const writePage = (rel: string, title: string, desc: string) => {
    const file = path.join(dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `<html><head><title>${title}</title><meta name="description" content="${desc}"></head></html>`);
  };
  writePage("index.html", "Estela — Local session inspector", "Inspect local coding-agent session logs.");
  writePage("docs/index.html", "User guide · Estela", "Redirect shell.");
  writePage("demo/index.html", "Demo", "Sample report.");
  for (const [rel, title, desc] of CANONICAL_DOCS) {
    writePage(rel, `${title} · Estela`, desc);
  }
  return dir;
}

describe("writeSeoFiles", () => {
  it("writes sitemap.xml, robots.txt, and llms.txt at root base path", () => {
    const distDir = createFixtureDist();
    const res = writeSeoFiles({ distDir, siteOrigin: "https://estela.run", siteBase: "/" });
    expect(res.urls).toHaveLength(15);
    expect(res.urls[0]).toBe("https://estela.run/");
    expect(res.urls).not.toContain("https://estela.run/docs/");
    expect(res.urls).not.toContain("https://estela.run/demo/");

    const sitemap = readFileSync(path.join(distDir, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("<loc>https://estela.run/</loc>");
    expect(sitemap).toContain("<loc>https://estela.run/docs/guide/getting-started/</loc>");
    expect(sitemap).toContain("<loc>https://estela.run/docs/reference/export-formats/</loc>");
    expect(sitemap).not.toContain("<loc>https://estela.run/docs/</loc>");
    expect(sitemap).not.toContain("/demo/");

    const robots = readFileSync(path.join(distDir, "robots.txt"), "utf8");
    expect(robots).toBe("User-agent: *\nAllow: /\n\nSitemap: https://estela.run/sitemap.xml\n");

    const llms = readFileSync(path.join(distDir, "llms.txt"), "utf8");
    expect(llms).toContain("# Estela");
    expect(llms).toContain("- [Supported agents](https://estela.run/docs/guide/supported-agents/): Paths & limits.");
    expect(llms).toContain("## Reference");
  });

  it("respects custom ESTELA_SITE_BASE subpaths", () => {
    const distDir = createFixtureDist();
    writeSeoFiles({ distDir, siteOrigin: "https://estela.run", siteBase: "/preview" });
    const robots = readFileSync(path.join(distDir, "robots.txt"), "utf8");
    expect(robots).toContain("Sitemap: https://estela.run/preview/sitemap.xml");
    const sitemap = readFileSync(path.join(distDir, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("<loc>https://estela.run/preview/</loc>");
    expect(sitemap).toContain("<loc>https://estela.run/preview/docs/guide/privacy/</loc>");
  });

  it("fails if maintainer docs appear in output", () => {
    const distDir = createFixtureDist();
    mkdirSync(path.join(distDir, "docs/design"), { recursive: true });
    writeFileSync(path.join(distDir, "docs/design/index.html"), "<html></html>");
    expect(() => writeSeoFiles({ distDir, siteOrigin: "https://estela.run", siteBase: "/" })).toThrow(
      /maintainer docs/
    );
  });
});
