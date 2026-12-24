import type { Locale } from "@/i18n/locale.ts";

export const SITE_ORIGIN = "https://perfectpan.github.io";
export const REPOSITORY = "https://github.com/PerfectPan/estela";
export const NPM = "https://www.npmjs.com/package/@rivus/estela";
export const INSTALL_COMMAND = "npx @rivus/estela";
const blob = (path: string) => `${REPOSITORY}/blob/main/${path}`;
export const DOC_LINKS: Record<string, Record<Locale, string>> = {
  readme: { en: blob("README.md"), "zh-CN": blob("README.zh-CN.md") },
  contributing: { en: blob("CONTRIBUTING.md"), "zh-CN": blob("CONTRIBUTING.md") }
};
export const [CHANGELOG, SECURITY] = [blob("apps/cli/CHANGELOG.md"), blob("SECURITY.md")];
