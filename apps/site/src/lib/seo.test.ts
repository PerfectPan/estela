import { describe, expect, it } from "vite-plus/test";
import { SITE_ORIGIN } from "@/content/links.ts";
import { absoluteSiteUrl, socialHead } from "./seo.ts";

describe("socialHead", () => {
  it("builds canonical, Open Graph, Twitter Card, and default robots metadata", () => {
    const head = socialHead({
      type: "website",
      title: "Estela",
      description: "Local session inspector.",
      canonicalPath: "/",
      imageAlt: "Sample timeline"
    });
    const expectedUrl = new URL("", `${SITE_ORIGIN}${import.meta.env.BASE_URL}`).href;
    const expectedImage = absoluteSiteUrl("/og-image.png");
    expect(head.meta).toContainEqual({ name: "robots", content: "index, follow" });
    expect(head.meta).toContainEqual({ property: "og:type", content: "website" });
    expect(head.meta).toContainEqual({ property: "og:locale", content: "en_US" });
    expect(head.meta).toContainEqual({ property: "og:locale:alternate", content: "zh_CN" });
    expect(head.meta).toContainEqual({ property: "og:image", content: expectedImage });
    expect(head.meta).toContainEqual({ property: "og:image:type", content: "image/png" });
    expect(head.meta).toContainEqual({ property: "og:image:width", content: "1200" });
    expect(head.meta).toContainEqual({ property: "og:image:height", content: "630" });
    expect(head.meta).toContainEqual({ property: "og:image:alt", content: "Sample timeline" });
    expect(head.meta).toContainEqual({ name: "twitter:card", content: "summary_large_image" });
    expect(head.meta).toContainEqual({ name: "twitter:image", content: expectedImage });
    expect(head.meta).toContainEqual({ name: "twitter:image:alt", content: "Sample timeline" });
    expect(head.links).toEqual([{ rel: "canonical", href: expectedUrl }]);
  });

  it("supports overriding the robots directive", () => {
    const head = socialHead({
      type: "article",
      title: "Docs · Estela",
      description: "Docs summary.",
      canonicalPath: "/docs/guide/",
      imageAlt: "Sample timeline",
      robots: "noindex, follow"
    });
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
    expect(head.meta.filter((entry) => "name" in entry && entry.name === "robots")).toHaveLength(1);
  });
});
