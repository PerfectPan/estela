import type { Dictionary } from '@/i18n/dictionary.en.ts'
import type { Locale } from '@/i18n/locale.ts'
import { ArrowRightIcon, GithubIcon } from '@/components/icons.tsx'
import { buttonVariants } from '@/components/ui/button.tsx'
import { REPOSITORY } from '@/content/links.ts'
import { useLanguage } from '@/hooks/use-language.ts'
import { dictionaryOf } from '@/i18n/locale.ts'
import { cx } from '@/lib/cva.ts'
import { sessionShape } from '@/scene/session-shape.ts'
import { WakeScene } from '@/scene/wake-scene.tsx'
import { InstallCommand, SectionHeading, SiteFooter, SiteHeader } from './chrome.tsx'
import { AnswerFigure } from './figures.tsx'
import { AgentsGrid, Commands, DocsLinks, Elsewhere, LiveDemo, Privacy, ShowcaseVideo } from './sections.tsx'

// Both trees are prerendered; <html lang>, which the boot script sets before hydration, picks the visible one.
const TREE_VIS: Record<Locale, string> = {
  en: 'in-[html[lang="zh-CN"]]:invisible in-[html[lang="zh-CN"]]:pointer-events-none',
  'zh-CN': 'invisible pointer-events-none in-[html[lang="zh-CN"]]:visible in-[html[lang="zh-CN"]]:pointer-events-auto',
}
const HERO_GRID =
  'mx-auto grid max-w-[1240px] px-5 md:px-8 lg:min-h-[min(820px,calc(100svh-56px))] lg:grid-cols-[minmax(0,560px)_1fr] lg:items-center'
const HERO_GLOW =
  'absolute top-[-10%] right-[-10%] -z-10 h-[90%] w-[70%] rounded-full bg-[radial-gradient(closest-side,var(--glow),transparent)]'
const SCENE_CLS =
  '-mx-5 h-[380px] sm:h-[460px] md:-mx-8 lg:absolute lg:inset-y-0 lg:right-0 lg:mx-0 lg:h-auto lg:w-[60%] lg:[mask-image:linear-gradient(to_right,transparent,#000_18%)]'
const CARD_CLS =
  'group flex flex-col overflow-hidden rounded-xl border border-border bg-secondary transition-colors hover:border-input'

function Hero({ locale, t, topId }: { locale: Locale; t: Dictionary; topId: string }) {
  const h = t.hero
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
          <h1 className="display display-zh-size text-[clamp(42px,6.2vw,80px)]">
            {h.titleLead}
            <span className="display-tail text-muted-foreground">{h.titleTail}</span>
          </h1>
          <p className="mt-6 max-w-[520px] text-[17px] leading-relaxed text-muted-foreground">{h.lead}</p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <InstallCommand t={t} />
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <a href="#demo" className={buttonVariants({ size: 'lg' })}>
              {h.demo}
              <ArrowRightIcon />
            </a>
            <a href={REPOSITORY} rel="noopener" className={buttonVariants({ size: 'lg', variant: 'outline' })}>
              <GithubIcon />
              {h.source}
            </a>
          </div>
          <ul className="mt-9 flex flex-wrap gap-x-5 gap-y-2 font-mono text-[12px] text-muted-foreground">
            {h.facts.map(fact => (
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
  )
}

function Answers({ t, sectionId, headingId }: { t: Dictionary; sectionId: string; headingId: string }) {
  const shape = sessionShape()
  return (
    <section aria-labelledby={headingId} id={sectionId} className="mx-auto max-w-[1240px] px-5 py-24 md:px-8 md:py-32">
      <SectionHeading id={headingId} eyebrow={t.answers.eyebrow} title={t.answers.title} />
      <div className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {t.answers.items.map((item, i) => {
          const wide = i === 0 || i === t.answers.items.length - 1
          const box = cx(
            'flex items-center border-b border-border bg-background/50 p-6 md:p-8',
            wide && 'md:w-[46%] md:border-r md:border-b-0 lg:w-[40%]',
          )
          const h3 = cx('font-semibold tracking-[-0.015em]', wide ? 'text-[24px] md:text-[28px]' : 'text-[19px]')
          return (
            <article key={item.id} className={cx(CARD_CLS, wide && 'md:col-span-2 md:flex-row lg:col-span-3')}>
              <div className={box}>
                <div className="flex aspect-[16/7] w-full flex-col justify-center">
                  <AnswerFigure id={item.id} shape={shape} t={t} />
                </div>
              </div>
              <div className={cx('p-6 md:p-8', wide && 'md:flex md:flex-1 md:flex-col md:justify-center')}>
                <h3 className={h3}>{item.title}</h3>
                <p className="mt-3 leading-relaxed text-muted-foreground">{item.body}</p>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

function LandingPage({ locale }: { locale: Locale }) {
  const active = useLanguage().lang === locale
  const t = dictionaryOf(locale)
  const id = (name: string) => (active ? name : `${locale}-${name}`)
  const cls = cx(TREE_VIS[locale], 'col-start-1 row-start-1 min-w-0')
  return (
    <div lang={locale} data-lang={locale} aria-hidden={!active} className={cls}>
      <SiteHeader locale={locale} t={t} />
      <main id={id('main')}>
        <Hero locale={locale} t={t} topId={id('top')} />
        <Answers t={t} sectionId={id('features')} headingId={id('features-title')} />
        <ShowcaseVideo t={t} sectionId={id('showcase')} headingId={id('showcase-title')} active={active} />
        <LiveDemo t={t} sectionId={id('demo')} headingId={id('demo-title')} active={active} />
        <Commands t={t} headingId={id('commands-title')} />
        <Elsewhere t={t} headingId={id('elsewhere-title')} />
        <AgentsGrid t={t} sectionId={id('agents')} headingId={id('agents-title')} />
        <Privacy t={t} sectionId={id('privacy')} headingId={id('privacy-title')} />
        <DocsLinks locale={locale} t={t} sectionId={id('docs')} headingId={id('docs-title')} />
      </main>
      <SiteFooter t={t} />
    </div>
  )
}

export const Landing = () => (
  <div className="grid">
    <LandingPage locale="en" />
    <LandingPage locale="zh-CN" />
  </div>
)
