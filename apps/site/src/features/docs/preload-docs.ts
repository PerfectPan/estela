import { loadDoc } from "./doc-loader.ts";
import { docsSplatFromPathname, slugsFromSplat } from "./docs-path.ts";
import { source } from "./source.ts";

export async function preloadDocsForSlugs(
  slugs: string[],
  htmlLang: string,
  includeEnglishFallback = false
): Promise<void> {
  const langs =
    htmlLang === "zh-CN" && includeEnglishFallback
      ? (["en", "zh-CN"] as const)
      : htmlLang === "zh-CN"
        ? (["zh-CN"] as const)
        : (["en"] as const);
  const paths = new Set(langs.map((l) => source.getPage(slugs, l)?.path).filter((p): p is string => Boolean(p)));
  await Promise.allSettled([...paths].map(loadDoc));
}

export async function preloadDocsForLocation(pathname: string, htmlLang: string): Promise<void> {
  await preloadDocsForSlugs(slugsFromSplat(docsSplatFromPathname(pathname)), htmlLang, true);
}
