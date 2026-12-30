import { SITE_ORIGIN } from "@/content/links.ts";

export const absoluteSiteUrl = (path: string): string =>
  new URL(path.replace(/^\//, ""), `${SITE_ORIGIN}${import.meta.env.BASE_URL}`).href;

export function socialHead(input: {
  type: "website" | "article";
  title: string;
  description: string;
  canonicalPath: string;
  imageAlt: string;
  robots?: string;
}) {
  const [url, image] = [absoluteSiteUrl(input.canonicalPath), absoluteSiteUrl("/og-image.png")];
  return {
    meta: [
      { title: input.title },
      { name: "description", content: input.description },
      { name: "robots", content: input.robots ?? "index, follow" },
      { property: "og:type", content: input.type },
      { property: "og:site_name", content: "Estela" },
      { property: "og:title", content: input.title },
      { property: "og:description", content: input.description },
      { property: "og:url", content: url },
      { property: "og:locale", content: "en_US" },
      { property: "og:locale:alternate", content: "zh_CN" },
      { property: "og:image", content: image },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: input.imageAlt },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: input.title },
      { name: "twitter:description", content: input.description },
      { name: "twitter:image", content: image },
      { name: "twitter:image:alt", content: input.imageAlt }
    ],
    links: [{ rel: "canonical", href: url }]
  };
}
