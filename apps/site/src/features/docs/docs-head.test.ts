import { describe, expect, it } from "vite-plus/test";
import { SITE_ORIGIN } from "@/content/links.ts";
import { absoluteSiteUrl } from "@/lib/seo.ts";
import { docDescription } from "./doc-descriptions.ts";
import { docsHead, docsPageMeta } from "./docs-head.ts";

// Catches regressions in docs `<title>`, description, social tags, robots, or canonical URL construction.
describe("docsHead", () => {
  it("formats page title, site description, social image, and canonical URL under SITE_ORIGIN and BASE_URL", () => {
    const head = docsHead({ title: "User Guide", description: "Per-page summary.", canonicalPath: "/docs/guide/" });
    const expectedCanonical = new URL("docs/guide/", `${SITE_ORIGIN}${import.meta.env.BASE_URL}`).href;
    const expectedImage = absoluteSiteUrl("/og-image.png");
    expect(head.meta).toContainEqual({ title: "User Guide · Estela" });
    expect(head.meta).toContainEqual({ name: "description", content: "Per-page summary." });
    expect(head.meta).toContainEqual({ name: "robots", content: "index, follow" });
    expect(head.meta).toContainEqual({ property: "og:url", content: expectedCanonical });
    expect(head.meta).toContainEqual({ property: "og:locale:alternate", content: "zh_CN" });
    expect(head.meta).toContainEqual({ property: "og:image", content: expectedImage });
    expect(head.meta).toContainEqual({ name: "twitter:card", content: "summary_large_image" });
    expect(head.meta).toContainEqual({ name: "twitter:image", content: expectedImage });
    expect(head.links).toEqual([{ rel: "canonical", href: expectedCanonical }]);
  });

  it("passes robots overrides through for redirect shells", () => {
    const head = docsHead(
      { title: "User Guide", description: "Per-page summary.", canonicalPath: "/docs/guide/" },
      { robots: "noindex, follow" }
    );
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
  });

  it("uses curated English doc descriptions in docsPageMeta", () => {
    expect(docsPageMeta(["guide", "privacy"], "/docs/guide/privacy/")).toEqual({
      title: "Privacy and redaction",
      description: docDescription("guide/privacy", "en"),
      canonicalPath: "/docs/guide/privacy/"
    });
    expect(docsPageMeta(["guide"], "/docs/guide/").description).toBe(docDescription("guide", "en"));
  });
});
