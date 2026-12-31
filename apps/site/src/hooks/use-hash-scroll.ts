import { useEffect, useRef } from "react";
import { useElementScrollRestoration, useRouterState } from "@tanstack/react-router";
import type { Locale } from "@/i18n/locale.ts";
import { loadDoc } from "@/features/docs/doc-loader.ts";
import { docs } from "@/features/docs/source.ts";
import { DOCS_PENDING_CLASS } from "@/i18n/lang-preference.ts";

function decodeHashId(url: string): string | undefined {
  if (!url.startsWith("#") || url.length <= 1) {
    return undefined;
  }
  try {
    return decodeURIComponent(url.slice(1));
  } catch {
    return undefined;
  }
}

/** @internal */
export function resolveCrossLocaleId(
  rawId: string,
  currentToc: readonly { url: string }[],
  siblingToc: readonly { url: string }[]
): string | undefined {
  const idx = siblingToc.findIndex((item) => decodeHashId(item.url) === rawId);
  if (idx === -1) {
    return undefined;
  }
  const match = currentToc[idx];
  return match ? decodeHashId(match.url) : undefined;
}

/** @internal */
export function canCommitHashScroll(args: {
  scrolledEntryKey: string | null;
  entryKey: string;
  path: string;
  targetPath: string;
  committedLang: Locale;
  readerLang: Locale;
  docsPending: boolean;
}): boolean {
  return (
    args.scrolledEntryKey !== args.entryKey &&
    args.path === args.targetPath &&
    args.committedLang === args.readerLang &&
    !args.docsPending
  );
}

export function useHashScroll(
  path: string,
  targetPath: string,
  committedLang: Locale,
  currentToc: readonly { url: string }[]
): void {
  const entryKey = useRouterState({
    select: (s) => {
      const loc = s.resolvedLocation ?? s.location;
      return loc.state.__TSR_key ?? loc.href;
    }
  });
  const saved = useElementScrollRestoration({ getElement: () => (typeof window === "undefined" ? null : window) });
  const scrolledRef = useRef<string | null>(null);
  const tocRef = useRef(currentToc);

  useEffect(() => {
    tocRef.current = currentToc;
  }, [currentToc]);

  useEffect(() => {
    const readerLang: Locale = document.documentElement.lang === "zh-CN" ? "zh-CN" : "en";
    if (
      !canCommitHashScroll({
        scrolledEntryKey: scrolledRef.current,
        entryKey,
        path,
        targetPath,
        committedLang,
        readerLang,
        docsPending: document.documentElement.classList.contains(DOCS_PENDING_CLASS)
      })
    ) {
      return;
    }
    if (saved) {
      scrolledRef.current = entryKey;
      window.scrollTo({ left: saved.scrollX, top: saved.scrollY, behavior: "instant" });
      return;
    }
    if (window.location.hash.length <= 1) {
      scrolledRef.current = entryKey;
      return;
    }
    let rawId: string;
    try {
      rawId = decodeURIComponent(window.location.hash.slice(1));
    } catch {
      // Malformed hash encoding.
      scrolledRef.current = entryKey;
      return;
    }
    const target = document.getElementById(rawId);
    if (target) {
      scrolledRef.current = entryKey;
      target.scrollIntoView();
      return;
    }
    const siblingPath = path.endsWith(".zh-CN.md")
      ? `${path.slice(0, -".zh-CN.md".length)}.md`
      : path.replace(/\.md$/, ".zh-CN.md");
    if (siblingPath === path || !docs.getPage(siblingPath)) {
      scrolledRef.current = entryKey;
      return;
    }
    let cancelled = false;
    void loadDoc(siblingPath).then(
      (sibling) => {
        if (cancelled) {
          return;
        }
        scrolledRef.current = entryKey;
        const mappedId = resolveCrossLocaleId(rawId, tocRef.current, sibling.toc);
        if (mappedId) {
          document.getElementById(mappedId)?.scrollIntoView();
        }
      },
      () => {
        // Sibling doc unavailable; stay at top.
        if (!cancelled) {
          scrolledRef.current = entryKey;
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [entryKey, path, targetPath, committedLang, saved]);
}
