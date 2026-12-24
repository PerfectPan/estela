import type { Locale } from "./locale.ts";

export const LANG_STORAGE_KEY = "estela-lang";
export const DOCS_PENDING_CLASS = "estela-docs-pending";
/** @internal */
export const DOCS_BOOT_TIMEOUT_MS = 3000;
export const DOCS_PENDING_TIMEOUT_MS = 800;

export const languageFrom = (stored: string | null, navigatorLanguage: string): Locale =>
  stored === "en" || stored === "zh-CN" ? stored : navigatorLanguage.toLowerCase().startsWith("zh") ? "zh-CN" : "en";

/** Inline `<head>` boot script: sets `<html lang>` and adds `estela-docs-pending` (with 3 s cap) for Chinese visitors. */
export function languageBootScript(): string {
  const pending = JSON.stringify(DOCS_PENDING_CLASS);
  return `var stored=null;try{stored=localStorage.getItem(${JSON.stringify(LANG_STORAGE_KEY)})}catch(e){}var language=typeof navigator!=="undefined"&&navigator.language?navigator.language:"";var lang=stored==="en"||stored==="zh-CN"?stored:language.toLowerCase().indexOf("zh")===0?"zh-CN":"en";document.documentElement.lang=lang;if(lang==="zh-CN"){document.documentElement.classList.add(${pending});if(typeof setTimeout==="function")setTimeout(function(){document.documentElement.classList.remove(${pending})},${DOCS_BOOT_TIMEOUT_MS});}`;
}
