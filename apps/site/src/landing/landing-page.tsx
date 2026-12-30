import { useLayoutEffect, useRef, useState } from "react";
import type { Locale } from "@/i18n/locale.ts";
import { useLandingReveal } from "@/hooks/use-landing-reveal.ts";
import { useLanguage } from "@/hooks/use-language.ts";
import { dictionaryOf } from "@/i18n/locale.ts";
import { cx } from "@/lib/cva.ts";
import { Answers } from "./answers.tsx";
import { Hero } from "./hero.tsx";
import { AgentsGrid } from "./sections/agents-grid.tsx";
import { Commands } from "./sections/commands.tsx";
import { DocsLinks } from "./sections/docs-links.tsx";
import { Elsewhere } from "./sections/elsewhere.tsx";
import { LiveDemo } from "./sections/live-demo.tsx";
import { Privacy } from "./sections/privacy.tsx";
import { ShowcaseVideo } from "./sections/showcase-video.tsx";
import { SiteFooter } from "./site-footer.tsx";
import { SiteHeader } from "./site-header.tsx";

// Both trees are prerendered; <html lang>, which the boot script sets before hydration, picks the visible one.
const TREE_VIS: Record<Locale, string> = {
  en: 'in-[html[lang="zh-CN"]]:hidden',
  "zh-CN": 'hidden in-[html[lang="zh-CN"]]:block'
};

function setMetaContent(selector: string, content: string) {
  const el = document.querySelector<HTMLMetaElement>(selector);
  if (el) {
    el.content = content;
  }
}

export function LandingPage({ locale }: { locale: Locale }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [hydrated, setHydrated] = useState(false);
  const active = useLanguage().lang === locale;
  const t = dictionaryOf(locale);
  useLandingReveal(rootRef, active);
  useLayoutEffect(() => {
    setHydrated(true);
    if (!active) {
      return;
    }
    document.title = t.meta.title;
    setMetaContent('meta[name="description"]', t.meta.description);
    setMetaContent('meta[property="og:title"]', t.meta.title);
    setMetaContent('meta[property="og:description"]', t.meta.description);
    setMetaContent('meta[name="twitter:title"]', t.meta.title);
    setMetaContent('meta[name="twitter:description"]', t.meta.description);
  }, [active, t.meta.description, t.meta.title]);
  const id = (name: string) => (active ? name : `${locale}-${name}`);
  const cls = cx(TREE_VIS[locale], "min-w-0");
  // Before hydration, display: none alone hides the inactive tree so <html lang="zh-CN"> never hits an inverted aria-hidden.
  const ariaHidden = hydrated ? !active : undefined;
  return (
    <div
      ref={rootRef}
      lang={locale}
      data-lang={locale}
      aria-hidden={ariaHidden}
      inert={hydrated && !active}
      className={cls}
    >
      <SiteHeader locale={locale} t={t} />
      <main id={id("main")}>
        <Hero locale={locale} t={t} topId={id("top")} />
        <Answers t={t} sectionId={id("features")} headingId={id("features-title")} />
        <ShowcaseVideo t={t} sectionId={id("showcase")} headingId={id("showcase-title")} active={active} />
        <LiveDemo t={t} sectionId={id("demo")} headingId={id("demo-title")} active={active} />
        <Commands t={t} headingId={id("commands-title")} />
        <Elsewhere t={t} headingId={id("elsewhere-title")} />
        <AgentsGrid t={t} sectionId={id("agents")} headingId={id("agents-title")} />
        <Privacy t={t} sectionId={id("privacy")} headingId={id("privacy-title")} />
        <DocsLinks locale={locale} t={t} sectionId={id("docs")} headingId={id("docs-title")} />
      </main>
      <SiteFooter t={t} />
    </div>
  );
}
