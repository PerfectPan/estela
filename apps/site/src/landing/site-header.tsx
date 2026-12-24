import { Link } from "@tanstack/react-router";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import { GithubIcon } from "@/components/icons/github-icon.tsx";
import { buttonVariants } from "@/components/ui/button.tsx";
import { REPOSITORY } from "@/content/links.ts";
import { LanguageSwitch } from "./language-switch.tsx";
import { SiteLogo } from "./site-logo.tsx";
import { ThemeToggle } from "./theme-toggle.tsx";

const HEADER_CLS =
  "sticky top-0 z-40 border-b border-border/70 bg-background/75 backdrop-blur-md supports-[backdrop-filter]:bg-background/60";

export function SiteHeader({ locale, t }: { locale: Locale; t: Dictionary }) {
  const anchors = [
    ["#features", t.nav.features],
    ["#demo", t.nav.demo],
    ["#agents", t.nav.agents],
    ["#privacy", t.nav.privacy]
  ] as const;
  const skipCls = "sr-only rounded-md bg-muted px-3 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2";
  const navCls = "rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground";
  const ghCls = buttonVariants({ variant: "ghost", className: "hidden sm:inline-flex" });
  return (
    <header className={HEADER_CLS}>
      <a href="#main" className={skipCls}>
        {t.nav.skip}
      </a>
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-6 px-5 md:px-8">
        <a href="#top" className="flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em]">
          <SiteLogo />
          Estela
        </a>
        <nav aria-label={t.nav.label} className="hidden items-center gap-1 lg:flex">
          {anchors.map(([href, label]) => (
            <a key={href} href={href} className={navCls}>
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link to="/docs/$/" params={{ _splat: "guide" }} className={buttonVariants({ variant: "ghost" })}>
            {t.nav.docs}
          </Link>
          <a href={REPOSITORY} className={ghCls} rel="noopener">
            <GithubIcon />
            GitHub
          </a>
          <LanguageSwitch locale={locale} t={t} />
          <ThemeToggle t={t} />
        </div>
      </div>
    </header>
  );
}
