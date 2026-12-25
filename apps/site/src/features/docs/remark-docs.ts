import path from "node:path";
import type { Image, Parents, Root } from "mdast";
import type { MdxJsxFlowElement } from "mdast-util-mdx-jsx";
import { visit } from "unist-util-visit";

const REPOSITORY_BLOB = "https://github.com/PerfectPan/estela/blob/main";
// Keep paired with `docs.docs.files` in `source.ts`.
const INCLUDED_DOC = /^docs\/(?:guide|reference|architecture)\/[^/]+(?:\.zh-CN)?\.md$/;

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
  if (resolved === "docs/design/README.md" || INCLUDED_DOC.test(resolved)) {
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
