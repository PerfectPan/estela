import { useEffect, useRef } from "react";
import { useElementScrollRestoration, useRouterState } from "@tanstack/react-router";
import type { Locale } from "@/i18n/locale.ts";
import { DOCS_PENDING_CLASS } from "@/i18n/lang-preference.ts";

export function useHashScroll(path: string, committedLang: Locale): void {
  const entryKey = useRouterState({
    select: (s) => {
      const loc = s.resolvedLocation ?? s.location;
      return loc.state.__TSR_key ?? loc.href;
    }
  });
  const saved = useElementScrollRestoration({ getElement: () => (typeof window === "undefined" ? null : window) });
  const scrolledRef = useRef<string | null>(null);

  useEffect(() => {
    const readerLang: Locale = document.documentElement.lang === "zh-CN" ? "zh-CN" : "en";
    if (
      scrolledRef.current === entryKey ||
      committedLang !== readerLang ||
      document.documentElement.classList.contains(DOCS_PENDING_CLASS)
    ) {
      return;
    }
    scrolledRef.current = entryKey;
    if (saved) {
      window.scrollTo({ left: saved.scrollX, top: saved.scrollY, behavior: "instant" });
      return;
    }
    if (window.location.hash.length <= 1) {
      return;
    }
    try {
      document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView();
    } catch {
      // Malformed hash encoding.
    }
  }, [entryKey, path, committedLang, saved]);
}
