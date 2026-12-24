import { runInNewContext } from "node:vm";
import { expect, it } from "vite-plus/test";
import { DOCS_BOOT_TIMEOUT_MS, DOCS_PENDING_CLASS, LANG_STORAGE_KEY, languageBootScript } from "./lang-preference.ts";

function boot(opts: {
  getItem: () => string | null;
  navigatorLanguage?: string;
  pathname?: string;
  setTimeout?: (fn: () => void, ms: number) => void;
}) {
  const classes = new Set<string>();
  const documentElement = {
    lang: "en",
    classList: { add: (v: string) => classes.add(v), remove: (v: string) => classes.delete(v) }
  };
  const location = { pathname: opts.pathname ?? "/estela/" };
  runInNewContext(languageBootScript(), {
    document: { documentElement },
    localStorage: { getItem: opts.getItem },
    navigator: { language: opts.navigatorLanguage ?? "en-US" },
    location,
    ...(opts.setTimeout ? { setTimeout: opts.setTimeout } : {})
  });
  return { documentElement, classes, location };
}

it("embeds storage key, pending class, and locale literals", () => {
  const script = languageBootScript();
  expect(script).toContain(JSON.stringify(LANG_STORAGE_KEY));
  expect(script).toContain(JSON.stringify(DOCS_PENDING_CLASS));
  expect(script).toContain('stored==="en"||stored==="zh-CN"');
  expect(script).toContain('indexOf("zh")===0');
  expect(script).toContain("document.documentElement.lang=lang");
  expect(script).not.toContain("/zh");
});

it.each(["/estela/", "/estela/docs"])("restores stored zh-CN at %s without rewriting URL", (pathname) => {
  const { documentElement, classes, location } = boot({ getItem: () => "zh-CN", pathname });
  expect([documentElement.lang, classes.has(DOCS_PENDING_CLASS), location.pathname]).toEqual(["zh-CN", true, pathname]);
});

it("falls back to navigator.language when storage is empty or throws", () => {
  for (const getItem of [
    () => null,
    () => {
      throw new Error("blocked");
    }
  ]) {
    const { documentElement, classes } = boot({ getItem, navigatorLanguage: "zh-Hans-CN" });
    expect([documentElement.lang, classes.has(DOCS_PENDING_CLASS)]).toEqual(["zh-CN", true]);
  }
});

it("schedules a 3 s boot cap clearing the pending class", () => {
  const scheduled: { fn: () => void; ms: number }[] = [];
  const { classes } = boot({ getItem: () => "zh-CN", setTimeout: (fn, ms) => scheduled.push({ fn, ms }) });
  expect(classes.has(DOCS_PENDING_CLASS)).toBe(true);
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0]?.ms).toBe(DOCS_BOOT_TIMEOUT_MS);
  scheduled[0]?.fn();
  expect(classes.has(DOCS_PENDING_CLASS)).toBe(false);
});
