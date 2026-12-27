import type { VirtualFile } from "fumadocs-core/source";
import { loader, update } from "fumadocs-core/source";
import { pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import { dictionaryOf } from "@/i18n/locale.ts";
import { docsI18n } from "@/i18n/translations.ts";
import { docsUrl } from "./docs-path.ts";

function extractDocTitle(source: string, filePath: string): string {
  let inFence = false;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```") || line.startsWith("~~~")) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = /^#\s+(.+?)\s*#*\s*$/.exec(line);
      if (m?.[1]) {
        return m[1];
      }
    }
  }
  return (filePath.split("/").pop() ?? filePath).replace(/(?:\.zh-CN)?\.mdx?$/, "");
}

export const docs = defineDocs({
  dir: "../../docs",
  docs: {
    // Keep paired with `INCLUDED_DOC` in `remark-docs.ts`.
    files: ["guide/*.md", "reference/*.md", "architecture/*.md", "design/README.md"],
    async: true,
    schema: ({ path, source }) =>
      pageSchema.extend({ title: pageSchema.shape.title.default(extractDocTitle(source, path)) })
  }
});

const [enD, zhD] = [dictionaryOf("en"), dictionaryOf("zh-CN")];
const metaPairs = (prefix: string, pages: string[], titles?: Record<"en" | "zh-CN", string>): VirtualFile[] =>
  (["en", "zh-CN"] as const).map((locale) => ({
    type: "meta",
    path: locale === "en" ? `${prefix}meta.json` : `${prefix}meta.zh-CN.json`,
    data: titles ? { title: titles[locale], defaultOpen: true, pages } : { pages }
  }));
const GUIDE_PAGES =
  "README getting-started concepts workspace supported-agents exports mcp dsh-plugin dim-plugin privacy troubleshooting ...".split(
    " "
  );
const META_FILES: VirtualFile[] = [
  ...metaPairs("", ["guide", "reference", "architecture/overview", "design/README", "..."]),
  ...metaPairs("guide/", GUIDE_PAGES, { en: enD.docsSidebar.guide, "zh-CN": zhD.docsSidebar.guide }),
  ...metaPairs("reference/", ["public-interface", "mcp-tools", "export-formats", "..."], {
    en: enD.docsSidebar.reference,
    "zh-CN": zhD.docsSidebar.reference
  })
];

export const source = loader({
  baseUrl: "/docs",
  i18n: docsI18n,
  slugs: (_file, getDefault) => {
    const s = getDefault();
    return s.at(-1) === "README" ? s.slice(0, -1) : s;
  },
  url: docsUrl,
  pageTree: {
    transformers: [
      {
        file(node) {
          const isDesign = node.url === "/docs/design" || node.url === "/docs/design/";
          return isDesign
            ? { ...node, name: dictionaryOf(this.locale === "zh-CN" ? "zh-CN" : "en").docsSidebar.design }
            : node;
        }
      }
    ]
  },
  source: update(docs.toFumadocsSource())
    .files((files) => [...files, ...META_FILES])
    .build()
});
