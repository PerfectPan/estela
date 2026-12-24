import { flatten, resolveTemplate, translator, type Flatten } from "@solid-primitives/i18n";
import { createSignal } from "solid-js";
import { en, type Dictionary } from "./dictionary.en.ts";
import { zhCN } from "./dictionary.zh-CN.ts";

export const LOCALES = ["en", "zh-CN"] as const;
export type Locale = (typeof LOCALES)[number];
type FlatDictionary = Flatten<Dictionary>;
export type MessageKey = {
  [K in keyof FlatDictionary]: FlatDictionary[K] extends string ? K : never;
}[keyof FlatDictionary];

const STORAGE_KEY = "estela-locale";
const dictionaries: Record<Locale, FlatDictionary> = { en: flatten(en), "zh-CN": flatten(zhCN) };
const [locale, setLocale] = createSignal<Locale>("en");
export { locale };
const t = translator(() => dictionaries[locale()], resolveTemplate);

function stored(): Locale | undefined {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return LOCALES.find((known) => known === value);
  } catch {
    return undefined;
  }
}

export function preferredLocale(languages: readonly string[] = navigator.languages): Locale {
  return stored() ?? ((languages.find((l) => l.length > 0) ?? "en").toLowerCase().startsWith("zh") ? "zh-CN" : "en");
}

export function applyLocale(next: Locale = preferredLocale(), target?: HTMLElement): void {
  setLocale(next);
  const host = target ?? document.documentElement;
  if (host.lang !== next) {
    host.lang = next;
  }
}

export function chooseLocale(next: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private mode: lasts for this page only.
  }
  applyLocale(next);
}

export function translate(key: MessageKey, params?: Record<string, string | number>): string {
  const value = t(key, params);
  return typeof value === "string" ? value : key;
}

export const plural = (count: number, one: MessageKey, many: MessageKey, formatted = String(count)): string =>
  count === 1 ? translate(one) : translate(many, { count: formatted });
