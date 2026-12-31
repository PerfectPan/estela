import { createFileRoute, useLoaderData, useParams } from "@tanstack/react-router";
import { docsHead, docsPageMeta } from "@/features/docs/docs-head.ts";
import { DocsScreen } from "@/features/docs/docs-page.tsx";
import { docsUrl, slugsFromSplat } from "@/features/docs/docs-path.ts";
import { preloadDocsForSlugs } from "@/features/docs/preload-docs.ts";
import { JsonLd, docsJsonLd } from "@/lib/json-ld.tsx";

function DocsPage() {
  const meta = useLoaderData({ from: "/docs/$" });
  return (
    <>
      <JsonLd data={docsJsonLd(meta)} />
      <DocsScreen splat={useParams({ from: "/docs/$" })._splat} />
    </>
  );
}

export const Route = createFileRoute("/docs/$")({
  component: DocsPage,
  loader: ({ params }) => {
    const slugs = slugsFromSplat(params._splat);
    const meta = docsPageMeta(slugs, docsUrl(slugs));
    if (import.meta.env.SSR) {
      return meta;
    }
    return preloadDocsForSlugs(slugs, document.documentElement.lang).then(() => meta);
  },
  head: ({ loaderData }) => docsHead(loaderData)
});
