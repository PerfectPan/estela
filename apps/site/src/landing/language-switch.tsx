import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import { useLanguage } from "@/hooks/use-language.ts";
import { LOCALES } from "@/i18n/locale.ts";
import { cx } from "@/lib/cva.ts";

const LANG_BTN =
  "cursor-pointer whitespace-nowrap shrink-0 rounded-[5px] px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground aria-pressed:shadow-[0_0_0_1px_var(--input)] sm:px-2.5";

export function LanguageSwitch({ locale, t, className }: { locale: Locale; t: Dictionary; className?: string }) {
  const { setLang } = useLanguage();
  return (
    <nav
      aria-label={t.nav.language}
      className={cx("flex shrink-0 rounded-md border border-border bg-secondary p-0.5", className)}
    >
      {LOCALES.map((e) => {
        const selected = e.locale === locale;
        const onClick = () => {
          if (!selected) {
            setLang(e.locale);
          }
        };
        return (
          <button
            key={e.locale}
            type="button"
            lang={e.locale}
            aria-pressed={selected}
            onClick={onClick}
            className={LANG_BTN}
          >
            {e.label}
          </button>
        );
      })}
    </nav>
  );
}
