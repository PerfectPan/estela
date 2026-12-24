import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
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
  it("includes every matched doc in en and zh-CN trees with localized design label", () => {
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
    for (const rel of matched) {
      const locale = rel.endsWith(".zh-CN.md") ? "zh-CN" : "en";
      const parts = rel.replace(/(?:\.zh-CN)?\.md$/, "").split("/");
      const page = source.getPage(parts.at(-1) === "README" ? parts.slice(0, -1) : parts, locale);
      expect(page, `missing page for ${rel}`).toBeDefined();
      expect((locale === "zh-CN" ? zhUrls : enUrls).has(page!.url), `${rel} missing from ${locale}`).toBe(true);
    }
    expect(enEntries.find((e) => e.url === "/docs/design")?.name).toBe("Visual design");
    expect(zhEntries.find((e) => e.url === "/docs/design")?.name).toBe("视觉设计");
  });
});
