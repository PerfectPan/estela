import { use, useLayoutEffect, useMemo } from "react";
import { getBreadcrumbItemsFromPath } from "fumadocs-core/breadcrumb";
import { Callout } from "fumadocs-ui/components/callout";
import { useTreeContext, useTreePath } from "fumadocs-ui/contexts/tree";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { Locale } from "@/i18n/locale.ts";
import { buttonVariants } from "@/components/ui/button.tsx";
import { useHashScroll } from "@/hooks/use-hash-scroll.ts";
import { DOCS_PENDING_CLASS } from "@/i18n/lang-preference.ts";
import { dictionaryOf } from "@/i18n/locale.ts";
import { cx } from "@/lib/cva.ts";
import { docDescription, syncDocumentMeta } from "./doc-descriptions.ts";
import { loadDoc } from "./doc-loader.ts";
import { formatDocsTitle } from "./docs-head.ts";
import { docs } from "./source.ts";

const TOC_LIST = { thumbBox: false };
const TITLE_CLS = "text-[2.25rem] leading-[1.15] font-semibold tracking-[-0.025em] text-balance";
const BODY_CLS = "max-w-[72ch] text-[1.03rem] leading-[1.7] text-pretty";
const RETRY_CLS = buttonVariants({ variant: "outline", className: "ms-2 h-7 px-2.5 text-xs" });

type ArticleProps = {
  path: string;
  targetPath: string;
  fallback: boolean;
  lang: Locale;
  targetLang: Locale;
  loadError: boolean;
  onRetry: () => void;
};

export function DocsArticle({ path, targetPath, fallback, lang, targetLang, loadError, onRetry }: ArticleProps) {
  const page = docs.getPage(path);
  if (!page) {
    throw new Error(`unknown page: ${path}`);
  }
  const loaded = use(loadDoc(path));
  const MDX = loaded.body;
  const [t, errDict] = [dictionaryOf(lang), dictionaryOf(targetLang)];
  const { root } = useTreeContext();
  const treePath = useTreePath();
  const redundantBreadcrumb = useMemo(() => {
    const items = getBreadcrumbItemsFromPath(root, treePath, {});
    return items.length === 1 && typeof items[0]?.name === "string" && items[0].name.trim() === page.title.trim();
  }, [root, treePath, page.title]);
  const slugKey = path.replace(/(?:\.zh-CN)?\.md$/, "").replace(/\/README$/, "");
  useLayoutEffect(() => {
    if (path !== targetPath) {
      return;
    }
    if (lang === "zh-CN") {
      document.documentElement.classList.remove(DOCS_PENDING_CLASS);
    }
    syncDocumentMeta({
      title: formatDocsTitle(page.title),
      description: docDescription(slugKey, lang) ?? t.meta.description
    });
  }, [path, targetPath, slugKey, lang, page.title, t.meta.description]);
  useHashScroll(path, targetPath, lang, loaded.toc);
  const tocOpts = { single: true, list: TOC_LIST };
  const sameLang = lang === targetLang;
  const loadErrorText = sameLang
    ? errDict.docsSidebar.loadErrorPage
    : targetLang === "en"
      ? errDict.docsSidebar.loadErrorEn
      : errDict.docsSidebar.loadErrorZh;
  const retryText = sameLang
    ? errDict.docsSidebar.retryPage
    : targetLang === "en"
      ? errDict.docsSidebar.retryEn
      : errDict.docsSidebar.retryZh;
  return (
    <DocsPage
      toc={loaded.toc}
      breadcrumb={{ enabled: !redundantBreadcrumb }}
      tableOfContent={tocOpts}
      tableOfContentPopover={{ list: TOC_LIST }}
    >
      <DocsTitle className={cx(TITLE_CLS, lang === "zh-CN" && "break-keep")}>{page.title}</DocsTitle>
      {page.description === undefined ? null : <DocsDescription>{page.description}</DocsDescription>}
      <DocsBody className={cx(BODY_CLS, lang === "zh-CN" && "[line-break:strict]")}>
        {loadError ? (
          <Callout>
            <span>{loadErrorText}</span>{" "}
            <button type="button" onClick={onRetry} className={RETRY_CLS}>
              {retryText}
            </button>
          </Callout>
        ) : null}
        {fallback ? <Callout>{t.docsSidebar.fallbackNotice}</Callout> : null}
        <MDX components={defaultMdxComponents} />
      </DocsBody>
    </DocsPage>
  );
}
