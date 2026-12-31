import { useCallback, useEffect, useRef, useState } from "react";
import type { Locale } from "@/i18n/locale.ts";
import { isDocLoaded, loadDoc } from "./doc-loader.ts";

export type SettledDocsTarget = {
  readonly splatKey: string;
  readonly lang: Locale;
  readonly path: string;
};

type ResolveArgs = {
  settled: SettledDocsTarget;
  target: SettledDocsTarget;
  targetLoaded: boolean;
  settledLoaded: boolean;
};

/** @internal */
export const resolveActiveDocsTarget = ({
  settled,
  target,
  targetLoaded,
  settledLoaded
}: ResolveArgs): SettledDocsTarget =>
  (settled.splatKey === target.splatKey && settled.lang === target.lang) || targetLoaded || !settledLoaded
    ? target
    : settled;

/** @internal */
export const reconcileSettledState = (current: SettledDocsTarget, next: SettledDocsTarget): SettledDocsTarget =>
  current.splatKey === next.splatKey && current.lang === next.lang && current.path === next.path ? current : next;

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
  const [settled, setSettled] = useState<SettledDocsTarget>(() => ({ splatKey, lang, path: targetPath }));
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const retryingRef = useRef(false);
  const target: SettledDocsTarget = { splatKey, lang, path: targetPath };
  const active = resolveActiveDocsTarget({
    settled,
    target,
    targetLoaded: isDocLoaded(targetPath),
    settledLoaded: isDocLoaded(settled.path)
  });

  useEffect(() => {
    let cancelled = false;
    void loadDoc(targetPath).then(
      () => {
        if (!cancelled) {
          retryingRef.current = false;
          setFailedPath(null);
          setSettled((cur) => reconcileSettledState(cur, { splatKey, lang, path: targetPath }));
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
  return { activePath: active.path, activeLang: active.lang, loadError: failedPath === targetPath, retry };
}
