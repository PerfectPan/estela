import { notFound } from "@tanstack/react-router";
import { dictionaryOf } from "@/i18n/locale.ts";
import { absoluteSiteUrl } from "@/landing/page-head.ts";
import { source } from "./source.ts";

export type DocsPageMeta = { title: string; description?: string; canonicalPath: string };

export const formatDocsTitle = (title: string): string => `${title} · Estela`;

export function docsPageMeta(slugs: readonly string[], canonicalPath: string): DocsPageMeta {
  const page = source.getPage([...slugs], "en");
  if (!page?.data.title) {
    throw notFound();
  }
  return { title: page.data.title, description: page.data.description, canonicalPath };
}

export function docsHead(meta: DocsPageMeta | undefined) {
  const fallback = dictionaryOf("en").meta.description;
  if (!meta) {
    return { meta: [{ title: "Estela" }, { name: "description", content: fallback }] };
  }
  const [title, description, url] = [
    formatDocsTitle(meta.title),
    meta.description?.trim() || fallback,
    absoluteSiteUrl(meta.canonicalPath)
  ];
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:type", content: "article" },
      { property: "og:site_name", content: "Estela" },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: url }
    ],
    links: [{ rel: "canonical", href: url }]
  };
}
