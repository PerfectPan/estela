import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";
import { ArrowRightIcon } from "@/components/icons/arrow-right-icon.tsx";
import { GithubIcon } from "@/components/icons/github-icon.tsx";
import { buttonVariants } from "@/components/ui/button.tsx";
import { REPOSITORY } from "@/content/links.ts";
import { WakeScene } from "@/scene/wake-scene.tsx";
import { InstallCommand } from "./install-command.tsx";

const HERO_GRID =
  "mx-auto grid max-w-[1240px] px-5 md:px-8 lg:min-h-[min(760px,calc(100svh-56px))] lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)] lg:items-center lg:gap-8 xl:min-h-[min(820px,calc(100svh-56px))] xl:grid-cols-[minmax(0,560px)_minmax(0,1fr)] xl:gap-10";
const HERO_GLOW =
  "absolute top-[-10%] right-[-10%] -z-10 h-[90%] w-[70%] rounded-full bg-[radial-gradient(closest-side,var(--glow),transparent)]";
const SCENE_CLS = "-mx-5 h-[360px] sm:h-[440px] md:-mx-8 lg:mx-0 lg:h-[480px] lg:w-full xl:h-[540px]";

export function Hero({ locale, t, topId }: { locale: Locale; t: Dictionary; topId: string }) {
  const h = t.hero;
  return (
    <section id={topId} className="relative isolate overflow-hidden border-b border-border">
      <div aria-hidden="true" className="axis-grid absolute inset-0 -z-10" />
      <div aria-hidden="true" className={HERO_GLOW} />
      <div className={HERO_GRID}>
        <div className="relative z-10 pt-14 pb-6 md:pt-20 lg:py-24">
          <p className="eyebrow mb-6 flex items-center gap-2.5">
            <span className="inline-block size-2 rounded-[2px] bg-kind-request" aria-hidden="true" />
            {h.eyebrow}
          </p>
          <h1 className="display display-zh-size text-[clamp(42px,6.2vw,80px)] text-balance">
            {h.titleLead}
            <span className="display-tail text-muted-foreground">{h.titleTail}</span>
          </h1>
          <p className="mt-6 max-w-[520px] text-[17px] leading-relaxed text-balance text-muted-foreground">{h.lead}</p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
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
          <ul className="mt-9 flex flex-wrap gap-x-5 gap-y-2 font-mono text-[12px] text-muted-foreground">
            {h.facts.map((fact) => (
              <li key={fact} className="flex items-center gap-2">
                <span className="size-1 rounded-full bg-subtle" aria-hidden="true" />
                {fact}
              </li>
            ))}
          </ul>
        </div>
        <WakeScene locale={locale} t={t} className={SCENE_CLS} />
      </div>
    </section>
  );
}
