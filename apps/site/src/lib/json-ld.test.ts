import { describe, expect, it } from "vite-plus/test";
import { docsJsonLd, landingJsonLd, serializeJsonLd } from "./json-ld.tsx";
import { absoluteSiteUrl } from "./seo.ts";

describe("json-ld", () => {
  it("escapes < so embedded JSON cannot break out of script elements", () => {
    expect(serializeJsonLd({ text: "</script><img src=x>" })).toBe('{"text":"\\u003c/script>\\u003cimg src=x>"}');
  });

  it("emits WebSite and SoftwareApplication nodes for the landing page", () => {
    const graph = landingJsonLd()["@graph"] as Record<string, unknown>[];
    expect(graph.map((node) => node["@type"])).toEqual(["WebSite", "SoftwareApplication"]);
    const app = graph[1]!;
    expect(app["url"]).toBe(absoluteSiteUrl("/"));
    expect(app["applicationCategory"]).toBe("DeveloperApplication");
    expect(app["isAccessibleForFree"]).toBe(true);
    expect(app["offers"]).toEqual({ "@type": "Offer", price: "0", priceCurrency: "USD" });
  });

  it("emits only real 200 canonical URLs in docs breadcrumbs", () => {
    const guideIndex = (docsJsonLd({ title: "User guide", canonicalPath: "/docs/guide/" })["@graph"] as any[])[1];
    expect(guideIndex.itemListElement.map((item: any) => item.item)).toEqual([
      absoluteSiteUrl("/"),
      absoluteSiteUrl("/docs/guide/")
    ]);

    const guideChild = (
      docsJsonLd({ title: "Privacy and redaction", canonicalPath: "/docs/guide/privacy/" })["@graph"] as any[]
    )[1];
    expect(guideChild.itemListElement.map((item: any) => item.item)).toEqual([
      absoluteSiteUrl("/"),
      absoluteSiteUrl("/docs/guide/"),
      absoluteSiteUrl("/docs/guide/privacy/")
    ]);

    const referencePage = (
      docsJsonLd({ title: "Public interface", canonicalPath: "/docs/reference/public-interface/" })["@graph"] as any[]
    )[1];
    expect(referencePage.itemListElement.map((item: any) => item.item)).toEqual([
      absoluteSiteUrl("/"),
      absoluteSiteUrl("/docs/reference/public-interface/")
    ]);
  });
});
