import { createFileRoute, redirect } from "@tanstack/react-router";
import { docsHead, docsPageMeta } from "@/features/docs/docs-head.ts";
import { DocsScreen } from "@/features/docs/docs-page.tsx";
import { DEFAULT_DOCS_SPLAT, slugsFromSplat } from "@/features/docs/docs-path.ts";

export const Route = createFileRoute("/docs/")({
  component: () => <DocsScreen splat={DEFAULT_DOCS_SPLAT} />,
  beforeLoad: () => {
    if (!import.meta.env.SSR) {
      throw redirect({ to: "/docs/$/", params: { _splat: DEFAULT_DOCS_SPLAT }, replace: true });
    }
  },
  loader: () => docsPageMeta(slugsFromSplat(DEFAULT_DOCS_SPLAT), `/docs/${DEFAULT_DOCS_SPLAT}/`),
  head: ({ loaderData }) => {
    const base = docsHead(loaderData, { robots: "noindex, follow" });
    return {
      ...base,
      meta: [...base.meta, { httpEquiv: "refresh", content: `0;url=${import.meta.env.BASE_URL}docs/guide/` }]
    };
  }
});
