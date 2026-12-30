import { resolveTemplate, translator } from "@solid-primitives/i18n";
import { browserEn } from "./browser.en.ts";
import { browserZhCN } from "./browser.zh-CN.ts";
import { locale } from "./locale.ts";

export type BrowserMessageKey = keyof typeof browserEn;
const raw = translator(() => (locale() === "en" ? browserEn : browserZhCN), resolveTemplate);
export const browserText = (key: BrowserMessageKey, params?: Record<string, string | number>): string => {
  const value = raw(key, params);
  return typeof value === "string" ? value : key;
};
export const browserPlural = (
  count: number,
  one: BrowserMessageKey,
  many: BrowserMessageKey,
  formatted = String(count)
): string => (count === 1 ? browserText(one) : browserText(many, { count: formatted }));
