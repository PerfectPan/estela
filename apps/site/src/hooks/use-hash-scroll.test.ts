import { describe, expect, it } from "vite-plus/test";
import { canCommitHashScroll, resolveCrossLocaleId } from "./use-hash-scroll.ts";

describe("canCommitHashScroll", () => {
  const base = {
    scrolledEntryKey: null,
    entryKey: "k1",
    path: "guide/concepts.zh-CN.md",
    targetPath: "guide/concepts.zh-CN.md",
    committedLang: "zh-CN" as const,
    readerLang: "zh-CN" as const,
    docsPending: false
  };

  it("allows committing only when the target page, locale, and pending state match", () => {
    expect(canCommitHashScroll(base)).toBe(true);
    expect(canCommitHashScroll({ ...base, path: "guide/privacy.zh-CN.md" })).toBe(false);
    expect(canCommitHashScroll({ ...base, scrolledEntryKey: "k1" })).toBe(false);
    expect(canCommitHashScroll({ ...base, committedLang: "en" })).toBe(false);
    expect(canCommitHashScroll({ ...base, docsPending: true })).toBe(false);
  });
});

describe("resolveCrossLocaleId", () => {
  it("maps a decoded sibling heading id to the matching index in currentToc", () => {
    const enToc = [{ url: "#what-stays-local" }, { url: "#the-session-index" }, { url: "#what-redaction-covers" }];
    const zhToc = [
      { url: "#留在本地的内容" },
      { url: "#%E4%BC%9A%E8%AF%9D%E7%B4%A2%E5%BC%95" },
      { url: "#脱敏覆盖的范围" }
    ];
    expect(resolveCrossLocaleId("会话索引", enToc, zhToc)).toBe("the-session-index");
    expect(resolveCrossLocaleId("the-session-index", zhToc, enToc)).toBe("会话索引");
  });

  it("returns undefined when the id is absent from siblingToc", () => {
    expect(resolveCrossLocaleId("missing", [{ url: "#a" }], [{ url: "#b" }])).toBeUndefined();
    expect(resolveCrossLocaleId("", [{ url: "#a" }], [{ url: "#" }])).toBeUndefined();
  });

  it("skips malformed percent-encoding without throwing", () => {
    const current = [{ url: "#bad" }, { url: "#valid-target" }];
    const sibling = [{ url: "#%E0%A4%A" }, { url: "#%E6%9C%89%E6%95%88" }];
    expect(resolveCrossLocaleId("有效", current, sibling)).toBe("valid-target");
    expect(resolveCrossLocaleId("%E0%A4%A", current, sibling)).toBeUndefined();
    expect(resolveCrossLocaleId("bad", [{ url: "#%E0%A4%A" }], [{ url: "#bad" }])).toBeUndefined();
  });

  it("returns undefined when the matched sibling index exceeds currentToc length", () => {
    expect(resolveCrossLocaleId("extra", [{ url: "#one" }], [{ url: "#first" }, { url: "#extra" }])).toBeUndefined();
  });
});
