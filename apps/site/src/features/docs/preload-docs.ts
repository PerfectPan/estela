import { loadDoc } from "./doc-loader.ts";
import { docsSplatFromPathname, slugsFromSplat } from "./docs-path.ts";
import { source } from "./source.ts";

export async function preloadDocsForLocation(pathname: string, htmlLang: string): Promise<void> {
  const slugs = slugsFromSplat(docsSplatFromPathname(pathname));
  const langs = htmlLang === "zh-CN" ? (["en", "zh-CN"] as const) : (["en"] as const);
  const paths = new Set(langs.map((l) => source.getPage(slugs, l)?.path).filter((p): p is string => Boolean(p)));
  await Promise.allSettled([...paths].map(loadDoc));
}
