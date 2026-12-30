import type { Dictionary } from "@/i18n/dictionary.en.ts";
import { CHANGELOG, DEVFRAME, NPM, REPOSITORY, SECURITY } from "@/content/links.ts";
import { SiteLogo } from "./site-logo.tsx";

export function SiteFooter({ t }: { t: Dictionary }) {
  const links = [
    [REPOSITORY, "GitHub"],
    [NPM, "npm"],
    [CHANGELOG, t.footer.changelog],
    [SECURITY, t.footer.security]
  ] as const;
  const footCls =
    "mx-auto flex max-w-[1240px] flex-col gap-6 px-5 py-10 md:flex-row md:items-center md:justify-between md:px-8";
  return (
    <footer className="border-t border-border bg-secondary">
      <div className={footCls}>
        <div className="flex flex-col gap-2">
          <span className="flex items-center gap-2.5 font-semibold">
            <SiteLogo size={18} />
            Estela
            <span className="font-mono text-[12px] font-normal text-muted-foreground">· {t.footer.license}</span>
          </span>
          <span className="text-[13px] text-muted-foreground">{t.footer.wake}</span>
          <span className="text-[13px] text-muted-foreground">
            {t.footer.builtWithPrefix}
            <a
              href={DEVFRAME}
              rel="noopener"
              className="underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground"
            >
              DevFrame
            </a>
            {t.footer.builtWithSuffix}
          </span>
        </div>
        <nav aria-label={t.nav.footer} className="flex flex-wrap gap-x-5 gap-y-2 text-[14px] text-muted-foreground">
          {links.map(([href, label]) => (
            <a
              key={label}
              href={href}
              rel="noopener"
              className="inline-flex min-h-6 items-center py-1 transition-colors hover:text-foreground"
            >
              {label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
