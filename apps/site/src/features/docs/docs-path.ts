import { normalizeBasePath } from "@/lib/site.ts";

export const DEFAULT_DOCS_SPLAT = "guide";

const docsBasePrefix = (baseUrl: string = import.meta.env.BASE_URL) => `${normalizeBasePath(baseUrl)}/docs`;

export const isDocsPath = (pathname: string, baseUrl: string = import.meta.env.BASE_URL): boolean => {
  const prefix = docsBasePrefix(baseUrl);
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
};

export const stripIndexHtmlSuffix = (pathname: string): string | null =>
  pathname.endsWith("/index.html") ? pathname.slice(0, -"index.html".length) : null;

export function docsSplatFromPathname(pathname: string, baseUrl: string = import.meta.env.BASE_URL): string {
  const prefix = docsBasePrefix(baseUrl);
  const trimmed = (pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "").replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    return DEFAULT_DOCS_SPLAT;
  }
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

export const slugsFromSplat = (splat: string | undefined): string[] => (splat ?? "").split("/").filter(Boolean);

export const docsUrl = (slugs: readonly string[]): string => {
  const path = slugs.filter(Boolean).join("/");
  return path ? `/docs/${path}/` : "/docs/";
};
