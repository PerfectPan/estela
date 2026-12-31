import { describe, expect, it } from "vite-plus/test";
import {
  type SettledDocsTarget,
  reconcileSettledState,
  resolveActiveDocsTarget,
  resolveLoadFailureAction
} from "./use-settled-docs-locale.ts";

describe("useSettledDocsLocale helpers", () => {
  it("keeps the last loaded target across pending locale switches and cross-page navigation", () => {
    const privacyEn: SettledDocsTarget = {
      splatKey: "guide/privacy",
      lang: "en",
      path: "guide/privacy.md"
    };
    const privacyZh: SettledDocsTarget = {
      splatKey: "guide/privacy",
      lang: "zh-CN",
      path: "guide/privacy.zh-CN.md"
    };
    const conceptsZh: SettledDocsTarget = {
      splatKey: "guide/concepts",
      lang: "zh-CN",
      path: "guide/concepts.zh-CN.md"
    };

    // Same-route pending locale switch holds settled page while loaded.
    expect(
      resolveActiveDocsTarget({ settled: privacyEn, target: privacyZh, targetLoaded: false, settledLoaded: true })
    ).toBe(privacyEn);
    // Cached locale switch commits immediately.
    expect(
      resolveActiveDocsTarget({ settled: privacyEn, target: privacyZh, targetLoaded: true, settledLoaded: true })
    ).toBe(privacyZh);
    // Cross-route pending navigation holds previous settled page while loaded.
    expect(
      resolveActiveDocsTarget({ settled: privacyEn, target: conceptsZh, targetLoaded: false, settledLoaded: true })
    ).toBe(privacyEn);
    // Initial SSR / cold hydration without a loaded settled page uses the target.
    expect(
      resolveActiveDocsTarget({ settled: privacyEn, target: conceptsZh, targetLoaded: false, settledLoaded: false })
    ).toBe(conceptsZh);
    // Cross-route navigation with a cached target commits immediately.
    expect(
      resolveActiveDocsTarget({ settled: privacyEn, target: conceptsZh, targetLoaded: true, settledLoaded: true })
    ).toBe(conceptsZh);
    // Already-settled route/locale returns the latest target even if unloaded.
    expect(
      resolveActiveDocsTarget({ settled: privacyZh, target: privacyZh, targetLoaded: false, settledLoaded: false })
    ).toBe(privacyZh);
  });

  it("reconciles settled state with reference stability and picks error vs reload on failure", () => {
    const cur: SettledDocsTarget = {
      splatKey: "guide/privacy",
      lang: "zh-CN",
      path: "guide/privacy.zh-CN.md"
    };
    expect(
      reconcileSettledState(cur, {
        splatKey: "guide/privacy",
        lang: "zh-CN",
        path: "guide/privacy.zh-CN.md"
      })
    ).toBe(cur);
    const nextLocale: SettledDocsTarget = {
      splatKey: "guide/privacy",
      lang: "en",
      path: "guide/privacy.md"
    };
    const nextRoute: SettledDocsTarget = {
      splatKey: "guide/concepts",
      lang: "zh-CN",
      path: "guide/concepts.zh-CN.md"
    };
    expect(reconcileSettledState(cur, nextLocale)).toBe(nextLocale);
    expect(reconcileSettledState(cur, nextRoute)).toBe(nextRoute);
    expect(resolveLoadFailureAction(false, "guide/privacy.zh-CN.md")).toEqual({
      action: "show-error",
      failedPath: "guide/privacy.zh-CN.md"
    });
    expect(resolveLoadFailureAction(true, "guide/privacy.zh-CN.md")).toEqual({ action: "reload", failedPath: null });
  });
});
