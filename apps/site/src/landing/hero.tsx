import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import { ArrowRightIcon } from "@/components/icons/arrow-right-icon.tsx";
import { GithubIcon } from "@/components/icons/github-icon.tsx";
import { buttonVariants } from "@/components/ui/button.tsx";
import { REPOSITORY } from "@/content/links.ts";
import { WakeScene } from "@/scene/wake-scene.tsx";
import { InstallCommand } from "./install-command.tsx";
import { SiteLogo } from "./site-logo.tsx";

const HERO_GRID =
  "mx-auto grid max-w-[1240px] px-5 md:px-8 lg:min-h-[min(700px,calc(100svh-56px))] lg:grid-cols-[minmax(0,500px)_minmax(0,1fr)] lg:items-center lg:gap-10 xl:min-h-[min(760px,calc(100svh-56px))] xl:grid-cols-[minmax(0,520px)_minmax(0,1fr)] xl:gap-12";
const HERO_GLOW =
  "absolute top-[-10%] right-[-10%] -z-10 h-[90%] w-[70%] rounded-full bg-[radial-gradient(closest-side,var(--glow),transparent)]";
const SCENE_CLS = "min-w-0 lg:w-full";

export function Hero({ locale, t, topId }: { locale: Locale; t: Dictionary; topId: string }) {
  const h = t.hero;
  return (
    <section id={topId} className="relative isolate overflow-hidden border-b border-border">
      <div aria-hidden="true" className="axis-grid absolute inset-0 -z-10" />
      <div aria-hidden="true" className={HERO_GLOW} />
      <div className={HERO_GRID}>
        <div className="relative z-10 min-w-0 pt-14 pb-6 md:pt-20 lg:py-12">
          <div className="hero-enter">
            <h1 className="m-0">
              <span className="flex items-center gap-3.5">
                <span className="shrink-0">
                  <SiteLogo size={38} />
                </span>
                <span className="display text-[clamp(46px,6.4vw,84px)]">{h.title}</span>
              </span>
              <span className="sr-only"> — </span>
              <span className="mt-4 block max-w-[520px] text-[clamp(22px,2.2vw,28px)] leading-[1.2] font-medium tracking-[-0.02em] text-balance text-foreground">
                {h.subtitle}
              </span>
            </h1>
            <p className="mt-4 max-w-[500px] text-[16px] leading-relaxed text-pretty text-muted-foreground">{h.lead}</p>
          </div>
          <div className="hero-enter" style={{ animationDelay: "60ms" }}>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
              <InstallCommand t={t} />
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <a href="#demo" className={buttonVariants({ size: "lg" })}>
                {h.demo}
                <ArrowRightIcon />
              </a>
              <a href={REPOSITORY} rel="noopener" className={buttonVariants({ size: "lg", variant: "outline" })}>
                <GithubIcon />
                {h.source}
              </a>
            </div>
            <ul className="mt-6 flex flex-col gap-1.5 font-mono text-[12px] text-muted-foreground sm:flex-row sm:flex-wrap sm:gap-x-5 sm:gap-y-2">
              {h.facts.map((fact) => (
                <li key={fact} className="flex items-center gap-2">
                  <span className="size-1 shrink-0 rounded-full bg-subtle" aria-hidden="true" />
                  {fact}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="hero-enter pb-10 lg:py-8" style={{ animationDelay: "90ms" }}>
          <WakeScene locale={locale} t={t} className={SCENE_CLS} />
        </div>
      </div>
    </section>
  );
}
