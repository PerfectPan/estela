import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { docDescription } from "./doc-descriptions.ts";
import { source } from "./source.ts";

function collect(nodes: ReturnType<typeof source.getPageTree>["children"]): { url: string; name: unknown }[] {
  const out: { url: string; name: unknown }[] = [];
  for (const n of nodes) {
    if (n.type === "page") {
      out.push({ url: n.url, name: n.name });
    } else if (n.type === "folder") {
      if (n.index) {
        out.push({ url: n.index.url, name: n.index.name });
      }
      out.push(...collect(n.children));
    }
  }
  return out;
}

describe("source page tree", () => {
  it("includes only the 14 public docs per locale with non-empty en and zh-CN descriptions", () => {
    const match = /\bfiles:\s*\[([^\]]*)\]/.exec(
      readFileSync(fileURLToPath(new URL("./source.ts", import.meta.url)), "utf8")
    );
    const globs = [...match![1]!.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    const matched = globSync(globs, { cwd: fileURLToPath(new URL("../../../../../docs", import.meta.url)) }).map((f) =>
      f.replaceAll("\\", "/")
    );
    expect(matched.length).toBeGreaterThan(0);
    const [enEntries, zhEntries] = [
      collect(source.getPageTree("en").children),
      collect(source.getPageTree("zh-CN").children)
    ];
    const [enUrls, zhUrls] = [new Set(enEntries.map((e) => e.url)), new Set(zhEntries.map((e) => e.url))];
    expect(enUrls.size).toBe(14);
    expect(zhUrls.size).toBe(14);
    for (const rel of matched) {
      const locale = rel.endsWith(".zh-CN.md") ? "zh-CN" : "en";
      const parts = rel.replace(/(?:\.zh-CN)?\.md$/, "").split("/");
      const slugs = parts.at(-1) === "README" ? parts.slice(0, -1) : parts;
      const page = source.getPage(slugs, locale);
      expect(page, `missing page for ${rel}`).toBeDefined();
      expect((locale === "zh-CN" ? zhUrls : enUrls).has(page!.url), `${rel} missing from ${locale}`).toBe(true);
      const slugKey = slugs.join("/");
      expect(docDescription(slugKey, "en")?.trim(), `missing en description for ${slugKey}`).toBeTruthy();
      expect(docDescription(slugKey, "zh-CN")?.trim(), `missing zh-CN description for ${slugKey}`).toBeTruthy();
    }
    for (const removed of [["design"], ["architecture", "overview"]] as const) {
      for (const locale of ["en", "zh-CN"] as const) {
        expect(source.getPage([...removed], locale), `unexpected ${removed.join("/")} in ${locale}`).toBeUndefined();
      }
      const url = `/docs/${removed.join("/")}/`;
      expect(enUrls.has(url)).toBe(false);
      expect(zhUrls.has(url)).toBe(false);
    }
  });
});
