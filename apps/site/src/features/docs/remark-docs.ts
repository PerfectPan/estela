import path from "node:path";
import { generateCodeBlockTabs } from "fumadocs-core/mdx-plugins/codeblock-utils";
import type { Code, Image, Parents, Root } from "mdast";
import type { MdxJsxFlowElement } from "mdast-util-mdx-jsx";
import { visit } from "unist-util-visit";
import { GLOBAL_PACKAGE_MANAGERS, PACKAGE_MANAGERS, PM_STORAGE_KEY, rewritePmBlock } from "../../lib/pm-command.ts";

const REPOSITORY_BLOB = "https://github.com/PerfectPan/estela/blob/main";
// Keep paired with `docs.docs.files` in `source.ts`.
const INCLUDED_DOC = /^docs\/(?:guide|reference)\/[^/]+(?:\.zh-CN)?\.md$/;

declare module "mdast" {
  interface Data {
    estelaImgAttrs?: { width?: string; height?: string };
  }
}

function toRepoDocPath(filePath: string): string {
  const norm = filePath.replaceAll("\\", "/");
  const idx = norm.lastIndexOf("/docs/");
  return idx !== -1 ? norm.slice(idx + 1) : norm.startsWith("docs/") ? norm : `docs/${norm.replace(/^\/+/, "")}`;
}

/** @internal */
export function rewriteDocLink(href: string, docFilePath: string): string {
  if (!href || href.startsWith("#") || href.startsWith("//") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
    return href;
  }
  const hashIdx = href.indexOf("#");
  const [rawPath, hash] = hashIdx === -1 ? [href, ""] : [href.slice(0, hashIdx), href.slice(hashIdx)];
  if (!rawPath) {
    return href;
  }
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(toRepoDocPath(docFilePath)), rawPath));
  if (resolved.startsWith("..")) {
    return href;
  }
  if (INCLUDED_DOC.test(resolved)) {
    const slug = resolved
      .slice(5)
      .replace(/(?:\.zh-CN)?\.md$/, "")
      .replace(/\/README$/, "");
    return `/docs/${slug}/${hash}`;
  }
  return `${REPOSITORY_BLOB}/${resolved}${hash}`;
}

const readAttr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1];

function parseImgHtml(value: string): Image | undefined {
  const s = value.trim();
  const src = /^<img\b[^>]*>$/i.test(s) ? readAttr(s, "src") : undefined;
  return src
    ? {
        type: "image",
        url: src,
        alt: readAttr(s, "alt") ?? "",
        data: { estelaImgAttrs: { width: readAttr(s, "width"), height: readAttr(s, "height") } }
      }
    : undefined;
}

function replaceHtmlWithImage(parent: Parents, index: number, img: Image): void {
  if (
    parent.type === "blockquote" ||
    parent.type === "listItem" ||
    parent.type === "footnoteDefinition" ||
    parent.type === "mdxJsxFlowElement"
  ) {
    parent.children[index] = { type: "paragraph", children: [img] };
  } else if (
    parent.type === "root" ||
    parent.type === "paragraph" ||
    parent.type === "heading" ||
    parent.type === "tableCell" ||
    parent.type === "emphasis" ||
    parent.type === "strong" ||
    parent.type === "delete" ||
    parent.type === "link" ||
    parent.type === "linkReference" ||
    parent.type === "mdxJsxTextElement"
  ) {
    parent.children[index] = img;
  }
}

function isPackageManagerBlock(node: Code): boolean {
  if (node.lang !== "sh" && node.lang !== "bash") {
    return false;
  }
  const lines = node.value
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    return false;
  }
  const hasPackageCmd = lines.some(
    (line) => line.startsWith("npx @rivus/") || line.startsWith("npm install -g @rivus/")
  );
  return (
    hasPackageCmd &&
    lines.every(
      (line) =>
        line.startsWith("npx ") || line.startsWith("npm install -g ") || line === "estela" || line.startsWith("estela ")
    )
  );
}

function replaceHtmlOrCode(parent: Parents, index: number, node: MdxJsxFlowElement): void {
  if ("children" in parent) {
    parent.children.splice(index, 1, node);
  }
}

function makePmTabs(code: string, meta?: string | null): MdxJsxFlowElement {
  const isGlobalInstall = code.split("\n").some((line) => line.trim().startsWith("npm install -g "));
  const managers = isGlobalInstall ? GLOBAL_PACKAGE_MANAGERS : PACKAGE_MANAGERS;
  return generateCodeBlockTabs({
    defaultValue: "npm",
    persist: { id: PM_STORAGE_KEY },
    attributes: [{ type: "mdxJsxAttribute", name: "data-pm-tabs", value: "" }],
    triggers: managers.map((pm) => ({ value: pm, children: [{ type: "text", value: pm }] })),
    tabs: managers.map((pm) => {
      const block: Code = { type: "code", lang: "sh", value: rewritePmBlock(code, pm) };
      if (meta) {
        block.meta = meta;
      }
      return { value: pm, children: [block] };
    })
  });
}

export function remarkDocsPre() {
  return (tree: Root, file: { path?: string }) => {
    if (!file.path) {
      throw new Error("remarkDocsPre expected a file path to resolve relative links");
    }
    const docFilePath = file.path;
    const firstH1 = tree.children.findIndex((c) => c.type === "heading" && c.depth === 1);
    if (firstH1 !== -1) {
      tree.children.splice(firstH1, 1);
    }
    visit(tree, (node, index, parent) => {
      if (node.type === "link") {
        node.url = rewriteDocLink(node.url, docFilePath);
      } else if (node.type === "code" && index !== undefined && parent && isPackageManagerBlock(node)) {
        replaceHtmlOrCode(parent, index, makePmTabs(node.value, node.meta));
        return "skip";
      } else if (node.type === "html" && index !== undefined && parent && !/^<!--[\s\S]*-->$/.test(node.value.trim())) {
        const img = parseImgHtml(node.value);
        if (img) {
          replaceHtmlWithImage(parent, index, img);
        } else {
          const loc =
            node.position?.start.line !== undefined ? `${docFilePath}:${node.position.start.line}` : docFilePath;
          throw new Error(`unexpected raw HTML in ${loc}: ${node.value.trim()}`);
        }
      }
    });
  };
}

export function remarkDocsPost() {
  const setAttr = (attrs: MdxJsxFlowElement["attributes"], name: string, value: string | undefined) => {
    if (value && !attrs.some((a) => a.type === "mdxJsxAttribute" && a.name === name)) {
      attrs.push({ type: "mdxJsxAttribute", name, value });
    }
  };
  return (tree: Root) => {
    visit(tree, "mdxJsxFlowElement", (node) => {
      if (node.name === "img" && node.data?.estelaImgAttrs) {
        setAttr(node.attributes, "width", node.data.estelaImgAttrs.width);
        setAttr(node.attributes, "height", node.data.estelaImgAttrs.height);
      }
    });
  };
}
