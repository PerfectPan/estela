import type { DocsPageMeta } from "@/features/docs/docs-head.ts";
import { NPM, REPOSITORY } from "@/content/links.ts";
import { dictionaryOf } from "@/i18n/locale.ts";
import { absoluteSiteUrl } from "./seo.ts";

/** @internal */
export const serializeJsonLd = (data: Record<string, unknown>): string =>
  JSON.stringify(data).replaceAll("<", "\\u003c");

export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}

export function landingJsonLd(): Record<string, unknown> {
  const en = dictionaryOf("en");
  const rootUrl = absoluteSiteUrl("/");
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${rootUrl}#website`,
        url: rootUrl,
        name: "Estela",
        description: en.meta.description,
        inLanguage: ["en", "zh-CN"]
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${rootUrl}#software`,
        name: "Estela",
        url: rootUrl,
        image: absoluteSiteUrl("/og-image.png"),
        description: en.meta.description,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "macOS, Linux, Windows",
        softwareRequirements: "Node.js 24+",
        license: "https://spdx.org/licenses/GPL-3.0-only.html",
        isAccessibleForFree: true,
        downloadUrl: NPM,
        sameAs: [REPOSITORY, NPM],
        featureList: en.answers.items.map((item) => item.title),
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }
      }
    ]
  };
}

export function docsJsonLd(meta: DocsPageMeta): Record<string, unknown> {
  const en = dictionaryOf("en");
  const rootUrl = absoluteSiteUrl("/");
  const pageUrl = absoluteSiteUrl(meta.canonicalPath);
  const guideUrl = absoluteSiteUrl("/docs/guide/");
  const description = meta.description?.trim() || en.meta.description;
  const org = { "@type": "Organization", name: "Estela", url: rootUrl };
  const isGuideSubpage = meta.canonicalPath.startsWith("/docs/guide/") && meta.canonicalPath !== "/docs/guide/";
  const crumbs = isGuideSubpage
    ? [
        { name: "Estela", item: rootUrl },
        { name: "User guide", item: guideUrl },
        { name: meta.title, item: pageUrl }
      ]
    : [
        { name: "Estela", item: rootUrl },
        { name: meta.title, item: pageUrl }
      ];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        "@id": `${pageUrl}#article`,
        headline: meta.title,
        description,
        url: pageUrl,
        image: absoluteSiteUrl("/og-image.png"),
        inLanguage: ["en", "zh-CN"],
        isPartOf: { "@id": `${rootUrl}#website` },
        about: { "@id": `${rootUrl}#software` },
        author: org,
        publisher: org
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map((crumb, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: crumb.name,
          item: crumb.item
        }))
      }
    ]
  };
}
