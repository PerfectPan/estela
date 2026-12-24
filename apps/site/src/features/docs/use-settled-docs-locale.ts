import { useCallback, useEffect, useRef, useState } from "react";
import type { Locale } from "@/i18n/locale.ts";
import { isDocLoaded, loadDoc } from "./doc-loader.ts";

type Settled = { readonly splatKey: string; readonly lang: Locale };
type ResolveArgs = { settled: Settled; splatKey: string; lang: Locale; targetLoaded: boolean };

/** @internal */
export const resolveActiveLocale = ({ settled, splatKey, lang, targetLoaded }: ResolveArgs): Locale =>
  settled.splatKey !== splatKey || settled.lang === lang || targetLoaded ? lang : settled.lang;

/** @internal */
export const reconcileSettledState = (current: Settled, next: Settled): Settled =>
  current.splatKey === next.splatKey && current.lang === next.lang ? current : next;

/** @internal */
export const resolveLoadFailureAction = (
  retrying: boolean,
  targetPath: string
): { action: "reload"; failedPath: null } | { action: "show-error"; failedPath: string } =>
  retrying ? { action: "reload", failedPath: null } : { action: "show-error", failedPath: targetPath };

export function useSettledDocsLocale({
  splatKey,
  lang,
  targetPath
}: {
  splatKey: string;
  lang: Locale;
  targetPath: string;
}) {
  const [settled, setSettled] = useState<Settled>({ splatKey, lang });
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const retryingRef = useRef(false);
  const activeLang = resolveActiveLocale({ settled, splatKey, lang, targetLoaded: isDocLoaded(targetPath) });

  useEffect(() => {
    let cancelled = false;
    void loadDoc(targetPath).then(
      () => {
        if (!cancelled) {
          retryingRef.current = false;
          setFailedPath(null);
          setSettled((cur) => reconcileSettledState(cur, { splatKey, lang }));
        }
      },
      (error: unknown) => {
        if (cancelled) {
          return;
        }
        console.error(`Failed to load doc module ${targetPath}:`, error);
        const outcome = resolveLoadFailureAction(retryingRef.current, targetPath);
        retryingRef.current = false;
        if (outcome.action === "reload") {
          window.location.reload();
        } else {
          setFailedPath(outcome.failedPath);
        }
      }
    );
    return () => void (cancelled = true);
  }, [targetPath, splatKey, lang, retryCount]);

  const retry = useCallback(() => {
    retryingRef.current = true;
    setFailedPath(null);
    setRetryCount((c) => c + 1);
  }, []);
  return { activeLang, loadError: failedPath === targetPath, retry };
}
