import { describe, expect, it } from "vite-plus/test";
import { reconcileSettledState, resolveActiveLocale, resolveLoadFailureAction } from "./use-settled-docs-locale.ts";

describe("useSettledDocsLocale helpers", () => {
  it("resolves active locale across same-route pending, cached, cross-page, and settled cases", () => {
    const s = { splatKey: "guide/privacy", lang: "en" as const };
    expect(resolveActiveLocale({ settled: s, splatKey: "guide/privacy", lang: "zh-CN", targetLoaded: false })).toBe(
      "en"
    );
    expect(resolveActiveLocale({ settled: s, splatKey: "guide/privacy", lang: "zh-CN", targetLoaded: true })).toBe(
      "zh-CN"
    );
    expect(resolveActiveLocale({ settled: s, splatKey: "guide/concepts", lang: "zh-CN", targetLoaded: false })).toBe(
      "zh-CN"
    );
    expect(
      resolveActiveLocale({
        settled: { ...s, lang: "zh-CN" },
        splatKey: "guide/privacy",
        lang: "zh-CN",
        targetLoaded: false
      })
    ).toBe("zh-CN");
  });

  it("reconciles settled state with reference stability and picks error vs reload on failure", () => {
    const cur = { splatKey: "guide/privacy", lang: "zh-CN" as const };
    expect(reconcileSettledState(cur, { splatKey: "guide/privacy", lang: "zh-CN" })).toBe(cur);
    const nextLocale = { splatKey: "guide/privacy", lang: "en" as const };
    const nextRoute = { splatKey: "guide/concepts", lang: "zh-CN" as const };
    expect(reconcileSettledState(cur, nextLocale)).toBe(nextLocale);
    expect(reconcileSettledState(cur, nextRoute)).toBe(nextRoute);
    expect(resolveLoadFailureAction(false, "guide/privacy.zh-CN.md")).toEqual({
      action: "show-error",
      failedPath: "guide/privacy.zh-CN.md"
    });
    expect(resolveLoadFailureAction(true, "guide/privacy.zh-CN.md")).toEqual({ action: "reload", failedPath: null });
  });
});
