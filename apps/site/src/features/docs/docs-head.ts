import { notFound } from "@tanstack/react-router";
import { dictionaryOf } from "@/i18n/locale.ts";
import { socialHead } from "@/lib/seo.ts";
import { docDescription } from "./doc-descriptions.ts";
import { source } from "./source.ts";

export type DocsPageMeta = { title: string; description?: string; canonicalPath: string };

export const formatDocsTitle = (title: string): string => `${title} · Estela`;

export function docsPageMeta(slugs: readonly string[], canonicalPath: string): DocsPageMeta {
  const page = source.getPage([...slugs], "en");
  if (!page?.data.title) {
    throw notFound();
  }
  return {
    title: page.data.title,
    description: docDescription(slugs.join("/"), "en") ?? page.data.description,
    canonicalPath
  };
}

export function docsHead(meta: DocsPageMeta | undefined, options?: { robots?: string }) {
  const t = dictionaryOf("en");
  const fallback = t.meta.description;
  if (!meta) {
    return {
      meta: [{ title: "Estela" }, { name: "description", content: fallback }],
      links: [] as { rel: string; href: string }[]
    };
  }
  return socialHead({
    type: "article",
    title: formatDocsTitle(meta.title),
    description: meta.description?.trim() || fallback,
    canonicalPath: meta.canonicalPath,
    imageAlt: t.hero.scene.label,
    robots: options?.robots
  });
}
