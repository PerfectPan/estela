import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Link, Root } from "mdast";
import { describe, expect, it } from "vite-plus/test";
import { remarkDocsPre, rewriteDocLink } from "./remark-docs.ts";

const BLOB = "https://github.com/PerfectPan/estela/blob/main";

describe("rewriteDocLink", () => {
  it("rewrites included docs to site URLs, non-included repo files to GitHub blob, and keeps externals/hashes", () => {
    const cases: [string, string, string][] = [
      ["concepts.md#model-saw", "/repo/docs/guide/getting-started.md", "/docs/guide/concepts/#model-saw"],
      ["../reference/mcp-tools.zh-CN.md#错误", "/repo/docs/guide/mcp.zh-CN.md", "/docs/reference/mcp-tools/#错误"],
      ["../guide/README.md", "/repo/docs/reference/public-interface.md", "/docs/guide/"],
      ["../guide/README.zh-CN.md", "/repo/docs/reference/public-interface.zh-CN.md", "/docs/guide/"],
      ["../design/README.md#tokens", "/repo/docs/guide/workspace.md", `${BLOB}/docs/design/README.md#tokens`],
      [
        "../../CONTRIBUTING.md#release-intent",
        "docs/reference/public-interface.md",
        `${BLOB}/CONTRIBUTING.md#release-intent`
      ],
      [
        "../../packages/server/src/catalog/session-catalog.ts",
        "docs/architecture/overview.md",
        `${BLOB}/packages/server/src/catalog/session-catalog.ts`
      ],
      ["../../skills/estela/SKILL.md", "docs/guide/mcp.md", `${BLOB}/skills/estela/SKILL.md`],
      ["session-workspace-dark.html", "docs/design/README.md", `${BLOB}/docs/design/session-workspace-dark.html`],
      ["../development/setup.md", "docs/guide/getting-started.md", `${BLOB}/docs/development/setup.md`],
      ["../assets/logo.svg", "docs/design/README.md", `${BLOB}/docs/assets/logo.svg`],
      ["https://github.com/PerfectPan/estela", "docs/guide/README.md", "https://github.com/PerfectPan/estela"],
      ["#cost", "docs/guide/workspace.md", "#cost"]
    ];
    for (const [href, from, expected] of cases) {
      expect(rewriteDocLink(href, from)).toBe(expected);
    }
  });

  it("matches every file covered by source.ts globs and sends every other docs/ file to GitHub", () => {
    const match = /\bfiles:\s*\[([^\]]*)\]/.exec(
      readFileSync(fileURLToPath(new URL("./source.ts", import.meta.url)), "utf8")
    );
    const globs = [...match![1]!.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    const docsRoot = fileURLToPath(new URL("../../../../../docs", import.meta.url));
    const norm = (f: string) => f.replaceAll("\\", "/");
    const included = new Set(globSync(globs, { cwd: docsRoot }).map(norm));
    expect(included.size).toBeGreaterThan(0);
    const allFiles = globSync("**/*", { cwd: docsRoot, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => norm(path.posix.join(norm(path.relative(docsRoot, e.parentPath)), e.name)))
      .sort();
    for (const rel of allFiles) {
      const out = rewriteDocLink(path.posix.relative("guide", rel), "docs/guide/README.md");
      if (included.has(rel)) {
        expect(out, `${rel} should link within /docs`).toMatch(/^\/docs\//);
      } else {
        expect(out, `${rel} should link to GitHub blob`).toBe(`${BLOB}/docs/${rel}`);
      }
    }
  });
});

describe("remarkDocsPre", () => {
  it("strips first H1, rewrites links, converts <img> HTML, ignores comments, and rejects bad HTML / missing path", () => {
    const linkNode: Link = { type: "link", url: "session-workspace-dark.html", children: [] };
    const tree: Root = {
      type: "root",
      children: [
        { type: "heading", depth: 1, children: [{ type: "text", value: "DevTools visual design" }] },
        { type: "paragraph", children: [linkNode] },
        { type: "html", value: '<img src="../assets/logo.svg" width="128" height="128" alt="Estela logo">' }
      ]
    };
    remarkDocsPre()(tree, { path: "/repo/docs/design/README.md" });
    expect(tree.children).toHaveLength(2);
    expect(linkNode.url).toBe(`${BLOB}/docs/design/session-workspace-dark.html`);
    expect(tree.children[1]).toEqual({
      type: "image",
      url: "../assets/logo.svg",
      alt: "Estela logo",
      data: { estelaImgAttrs: { width: "128", height: "128" } }
    });

    const commentTree: Root = { type: "root", children: [{ type: "html", value: "<!-- source-blob: abc -->" }] };
    expect(() => remarkDocsPre()(commentTree, { path: "/repo/docs/guide/workspace.md" })).not.toThrow();
    const badTree: Root = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            {
              type: "html",
              value: "<reason>",
              position: { start: { line: 77, column: 1 }, end: { line: 77, column: 9 } }
            }
          ]
        }
      ]
    };
    expect(() => remarkDocsPre()(badTree, { path: "/repo/docs/guide/workspace.md" })).toThrow(
      "/repo/docs/guide/workspace.md:77: <reason>"
    );
    expect(() => remarkDocsPre()({ type: "root", children: [] }, {})).toThrow("expected a file path");
  });

  it("transforms npx and global npm install blocks into CodeBlockTabs and leaves other shell blocks untouched", () => {
    const tree: Root = {
      type: "root",
      children: [
        { type: "code", lang: "sh", value: "npx @rivus/estela\nnpx @rivus/estela mcp" },
        { type: "code", lang: "sh", value: "npm install -g @rivus/estela\nestela" },
        { type: "code", lang: "sh", value: "pnpm install\npnpm build" },
        { type: "code", lang: "sh", value: "estela --pick" }
      ]
    };
    remarkDocsPre()(tree, { path: "/repo/docs/guide/getting-started.md" });
    expect(tree.children[0]?.type).toBe("mdxJsxFlowElement");
    expect(tree.children[1]?.type).toBe("mdxJsxFlowElement");
    expect(tree.children[2]).toEqual({ type: "code", lang: "sh", value: "pnpm install\npnpm build" });
    expect(tree.children[3]).toEqual({ type: "code", lang: "sh", value: "estela --pick" });

    const first = tree.children[0];
    if (first?.type !== "mdxJsxFlowElement") {
      throw new Error("expected CodeBlockTabs node");
    }
    expect(first.name).toBe("CodeBlockTabs");
    expect(first.attributes).toContainEqual({ type: "mdxJsxAttribute", name: "groupId", value: "estela-pm" });
    expect(first.children.slice(1).map((tab) => (tab.type === "mdxJsxFlowElement" ? tab.children[0] : null))).toEqual([
      { type: "code", lang: "sh", value: "npx @rivus/estela\nnpx @rivus/estela mcp" },
      { type: "code", lang: "sh", value: "pnpm dlx @rivus/estela\npnpm dlx @rivus/estela mcp" },
      { type: "code", lang: "sh", value: "yarn dlx @rivus/estela\nyarn dlx @rivus/estela mcp" },
      { type: "code", lang: "sh", value: "bunx @rivus/estela\nbunx @rivus/estela mcp" }
    ]);

    const second = tree.children[1];
    if (second?.type !== "mdxJsxFlowElement") {
      throw new Error("expected second CodeBlockTabs node");
    }
    const triggerList = second.children[0];
    if (triggerList?.type !== "mdxJsxFlowElement") {
      throw new Error("expected CodeBlockTabsList node");
    }
    expect(triggerList.children).toEqual(
      ["npm", "pnpm", "bun"].map((pm) => ({
        type: "mdxJsxFlowElement",
        name: "CodeBlockTabsTrigger",
        attributes: [{ type: "mdxJsxAttribute", name: "value", value: pm }],
        children: [{ type: "text", value: pm }]
      }))
    );
    expect(second.children.slice(1).map((tab) => (tab.type === "mdxJsxFlowElement" ? tab.children[0] : null))).toEqual([
      { type: "code", lang: "sh", value: "npm install -g @rivus/estela\nestela" },
      { type: "code", lang: "sh", value: "pnpm add -g @rivus/estela\nestela" },
      { type: "code", lang: "sh", value: "bun add -g @rivus/estela\nestela" }
    ]);
  });
});
