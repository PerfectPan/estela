export type SeoDocEntry = { key: string; url: string; title: string; description: string };

export function writeSeoFiles(options: { distDir: string; siteOrigin?: string; siteBase?: string }): {
  urls: string[];
  guides: SeoDocEntry[];
  references: SeoDocEntry[];
};
