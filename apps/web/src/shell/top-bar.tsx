import type { JSX } from "solid-js";
import { createSignal, For, Show } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon, type IconName } from "@/components/icon.tsx";
import { chooseLocale, locale, translate as t, type MessageKey } from "@/i18n/locale.ts";

export type ThemeMode = "system" | "light" | "dark";
const THEME_KEY = "estela-theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");
const [themeMode, setThemeMode] = createSignal<ThemeMode>("system");
const applyTheme = () => {
  const c = themeMode();
  document.documentElement.dataset.theme = c === "system" ? (media().matches ? "dark" : "light") : c;
};

export function initTheme(): void {
  let saved: ThemeMode = "system";
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "dark" || v === "light") {
      saved = v;
    }
  } catch {
    // Private mode.
  }
  setThemeMode(saved);
  applyTheme();
  media().addEventListener("change", () => {
    if (themeMode() === "system") {
      applyTheme();
    }
  });
}

function chooseTheme(next: ThemeMode): void {
  try {
    if (next === "system") {
      localStorage.removeItem(THEME_KEY);
    } else {
      localStorage.setItem(THEME_KEY, next);
    }
  } catch {
    // Private mode.
  }
  setThemeMode(next);
  applyTheme();
}

const nextTheme = (c: ThemeMode): ThemeMode => (c === "system" ? "light" : c === "light" ? "dark" : "system");
const isApplePlatform = () =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
const shortcutHint = () => (isApplePlatform() ? "⌘K" : "Ctrl+K");
const META: Record<ThemeMode, readonly [MessageKey, IconName]> = {
  system: ["common.themeSystem", "system"],
  light: ["common.themeLight", "sun"],
  dark: ["common.themeDark", "moon"]
};
const themeLabel = () =>
  t("common.themeSwitch", { mode: t(META[themeMode()][0]), next: t(META[nextTheme(themeMode())][0]) });
const langTarget = () => (locale() === "en" ? "中文" : "English");
const langSwitchLabel = () => t("common.languageSwitch", { lang: langTarget() });
const S = {
  bar: "flex h-[52px] shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3 sm:gap-4 sm:px-5",
  jump: "flex h-8 items-center gap-2 rounded-lg border border-input px-2 text-[12.5px] whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground sm:px-2.5 sm:text-[13px]",
  kbd: "hidden rounded border border-input px-[5px] py-px font-mono text-[11px] leading-none text-subtle sm:inline-block",
  icon: "grid size-8 shrink-0 place-items-center rounded-lg border border-input text-muted-foreground hover:bg-accent hover:text-foreground",
  lang: "grid h-8 min-w-8 shrink-0 place-items-center rounded-lg border border-input px-1.5 font-mono text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
} as const;

export function TopBar(props: {
  crumbs?: string[];
  onJump?: () => void;
  jumpLabel?: MessageKey;
  searchIcon?: boolean;
  actions?: JSX.Element;
  report?: boolean;
}) {
  const crumbs = () => props.crumbs ?? [];
  const switchTheme = () => chooseTheme(nextTheme(themeMode()));
  const switchLang = () => chooseLocale(locale() === "en" ? "zh-CN" : "en");
  return (
    <header class={S.bar}>
      <div class="flex min-w-0 items-center gap-2.5 sm:gap-3.5">
        <a href="#/" class="flex shrink-0 items-center gap-2 text-foreground sm:gap-2.5">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M3 17 L8.5 9 L13 14 L21 5"
              stroke="var(--foreground)"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle cx="3" cy="17" r="2" fill="var(--background)" stroke="var(--kind-request)" stroke-width="1.6" />
            <circle cx="8.5" cy="9" r="2" fill="var(--background)" stroke="var(--foreground)" stroke-width="1.6" />
            <circle cx="13" cy="14" r="2" fill="var(--background)" stroke="var(--foreground)" stroke-width="1.6" />
            <circle cx="21" cy="5" r="2" fill="var(--kind-request)" />
          </svg>
          <span class="text-[15px] font-semibold tracking-[-0.01em] whitespace-nowrap">{t("common.appName")}</span>
        </a>
        <nav aria-label={t("common.breadcrumb")} class="hidden min-w-0 items-center gap-2.5 text-[13px] sm:flex">
          <span class="shrink-0 text-subtle" aria-hidden="true">
            /
          </span>
          <Show
            when={props.report}
            fallback={
              <a
                href="#/"
                class={`shrink-0 whitespace-nowrap ${crumbs().length ? "text-muted-foreground hover:text-foreground" : "text-foreground"}`}
              >
                {t("common.sessions")}
              </a>
            }
          >
            <span class="shrink-0 whitespace-nowrap text-muted-foreground">{t("report.title")}</span>
          </Show>
          <For each={crumbs()}>
            {(crumb, i) => (
              <>
                <span class="shrink-0 text-subtle" aria-hidden="true">
                  /
                </span>
                <span
                  class={`min-w-0 truncate ${i() === crumbs().length - 1 ? "text-foreground" : "text-muted-foreground"}`}
                >
                  {crumb}
                </span>
              </>
            )}
          </For>
        </nav>
      </div>
      <div class="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
        <Btn class={S.jump} aria-keyshortcuts="Meta+K Control+K" onClick={() => props.onJump?.()}>
          <Show
            when={props.searchIcon}
            fallback={
              <span class="sm:hidden">
                <Icon name="search" />
              </span>
            }
          >
            <Icon name="search" />
          </Show>
          <span class="sr-only sm:not-sr-only">{t(props.jumpLabel ?? "common.goToEvents")}</span>
          <kbd aria-hidden="true" class={S.kbd}>
            {shortcutHint()}
          </kbd>
        </Btn>
        <Btn
          class={S.icon}
          aria-label={themeLabel()}
          title={themeLabel()}
          data-testid="theme-switch"
          data-mode={themeMode()}
          onClick={switchTheme}
        >
          <Icon name={META[themeMode()][1]} size={15} />
        </Btn>
        <Btn
          class={S.lang}
          aria-label={langSwitchLabel()}
          title={langSwitchLabel()}
          data-testid="language-switch"
          onClick={switchLang}
        >
          {t("common.languageShort")}
        </Btn>
        {props.actions}
      </div>
    </header>
  );
}
