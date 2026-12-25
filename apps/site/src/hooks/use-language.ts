import { createContext, startTransition, use, useCallback, useLayoutEffect, useState } from "react";
import type { Locale } from "@/i18n/locale.ts";

type LanguageValue = { readonly lang: Locale; readonly setLang: (next: Locale) => void };
type LanguageOptions = {
  readonly resolve: (stored: string | null, nav: string) => Locale;
  readonly storageKey: string;
  readonly pendingClass: string;
  readonly pendingTimeout: number;
};
const LanguageContext = createContext<LanguageValue | null>(null);
export const LanguageProvider = LanguageContext.Provider;

export function useLanguage(): LanguageValue {
  const value = use(LanguageContext);
  if (value === null) {
    throw new Error("useLanguage requires RootShell");
  }
  return value;
}

export function useLanguageState({
  resolve,
  storageKey,
  pendingClass,
  pendingTimeout
}: LanguageOptions): LanguageValue {
  const [lang, setLangState] = useState<Locale>("en");
  useLayoutEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(storageKey);
    } catch {
      // Storage blocked.
    }
    const resolved = resolve(stored, navigator.language || "");
    const el = document.documentElement;
    el.lang = resolved;
    if (resolved === "en") {
      el.classList.remove(pendingClass);
    }
    setLangState(resolved);
    const t = window.setTimeout(() => el.classList.remove(pendingClass), pendingTimeout);
    return () => window.clearTimeout(t);
  }, [resolve, storageKey, pendingClass, pendingTimeout]);

  const setLang = useCallback(
    (next: Locale) => {
      const [x, y] = [window.scrollX, window.scrollY];
      try {
        localStorage.setItem(storageKey, next);
      } catch {
        // Storage blocked; choice lasts for this page only.
      }
      document.documentElement.lang = next;
      document.documentElement.classList.remove(pendingClass);
      startTransition(() => setLangState(next));
      requestAnimationFrame(() => window.scrollTo(x, y));
    },
    [storageKey, pendingClass]
  );
  return { lang, setLang };
}
