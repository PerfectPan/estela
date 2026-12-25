import { Suspense } from "react";
import { notFound } from "@tanstack/react-router";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { useLanguage } from "@/hooks/use-language.ts";
import { DocsArticle } from "./docs-article.tsx";
import { DocsBrand } from "./docs-brand.tsx";
import { slugsFromSplat } from "./docs-path.ts";
import { DocsSidebarFooter } from "./docs-sidebar-footer.tsx";
import { source } from "./source.ts";
import { useSettledDocsLocale } from "./use-settled-docs-locale.ts";

export function DocsScreen({ splat }: { splat?: string }) {
  const { lang } = useLanguage();
  const slugs = slugsFromSplat(splat);
  const targetPage = source.getPage(slugs, lang);
  if (!targetPage) {
    throw notFound();
  }
  const { activeLang, loadError, retry } = useSettledDocsLocale({
    splatKey: slugs.join("/"),
    lang,
    targetPath: targetPage.path
  });
  const page = source.getPage(slugs, activeLang);
  if (!page) {
    throw notFound();
  }
  const sidebar = { className: "bg-fd-background border-e-fd-border/60", footer: <DocsSidebarFooter /> };
  const fallback = activeLang === "zh-CN" && !page.path.endsWith(".zh-CN.md");
  return (
    // Tailwind needs DOCS_PENDING_CLASS spelled out here.
    <div data-docs="" className="in-[.estela-docs-pending]:invisible">
      <DocsLayout
        i18n={false}
        themeSwitch={{ enabled: false }}
        nav={{ title: DocsBrand, url: "/" }}
        tree={source.getPageTree(activeLang)}
        sidebar={sidebar}
      >
        <Suspense>
          <DocsArticle
            path={page.path}
            fallback={fallback}
            lang={activeLang}
            targetLang={lang}
            loadError={loadError}
            onRetry={retry}
          />
        </Suspense>
      </DocsLayout>
    </div>
  );
}
