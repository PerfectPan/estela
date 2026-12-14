import { Fragment } from 'react'
import { Link } from '@tanstack/react-router'
import type { Dictionary } from '@/i18n/dictionary.en.ts'
import type { Locale } from '@/i18n/locale.ts'
import { ArrowRightIcon, ExternalIcon } from '@/components/icons.tsx'
import { buttonVariants } from '@/components/ui/button.tsx'
import { AGENTS } from '@/content/agents.ts'
import { DOC_LINKS } from '@/content/links.ts'
import { InstallCommand, SectionHeading } from './chrome.tsx'

const BASE = import.meta.env.BASE_URL
const VIDEO_SRC = `${BASE}media/estela-showcase.mp4`
const POSTER_SRC = `${BASE}media/estela-showcase-poster.webp`
const DEMO_URL = `${BASE}demo/`
const SPLATS: Record<string, string> = {
  guide: 'guide',
  reference: 'reference/public-interface',
  architecture: 'architecture/overview',
  design: 'design',
}
const DOC_CARD =
  'group flex h-full flex-col rounded-xl border border-border p-5 transition-colors hover:border-input hover:bg-secondary'
const WRAP = 'mx-auto max-w-[1240px] px-5 py-24 md:px-8 md:py-32'
const SPLIT = 'grid gap-12 lg:grid-cols-[minmax(0,420px)_1fr] lg:gap-20'
const SHADOW = 'shadow-[0_40px_120px_-40px_color-mix(in_srgb,var(--kind-request)_35%,transparent)]'
const MEDIA_DIMS = { width: 1920, height: 1080, className: 'block aspect-video w-full' } as const

type P = { t: Dictionary; sectionId?: string; headingId: string; active?: boolean; locale?: Locale }

export function ShowcaseVideo({ t, sectionId, headingId, active }: P) {
  const s = t.showcase
  const videoProps = { src: VIDEO_SRC, poster: POSTER_SRC, controls: true, playsInline: true, preload: 'none' } as const
  const capCls = 'border-t border-border px-4 py-2.5 font-mono text-[12px] text-muted-foreground'
  return (
    <section aria-labelledby={headingId} id={sectionId} className={WRAP}>
      <SectionHeading id={headingId} eyebrow={s.eyebrow} title={s.title} lead={s.lead} />
      <figure className={`mt-12 overflow-hidden rounded-xl border border-border bg-background ${SHADOW}`}>
        {active ? (
          <video aria-label={s.label} {...videoProps} {...MEDIA_DIMS} />
        ) : (
          <img src={POSTER_SRC} alt="" decoding="async" {...MEDIA_DIMS} />
        )}
        <figcaption className={capCls}>{s.meta}</figcaption>
      </figure>
    </section>
  )
}

export function LiveDemo({ t, sectionId, headingId, active }: P) {
  const d = t.demo
  const capCls = 'flex h-10 items-center gap-3 border-b border-border px-4 font-mono text-[12px] text-muted-foreground'
  const btnCls = buttonVariants({ size: 'lg', variant: 'outline' })
  return (
    <section aria-labelledby={headingId} id={sectionId} className="border-y border-border bg-secondary">
      <div className={WRAP}>
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading id={headingId} eyebrow={d.eyebrow} title={d.title} lead={d.lead} />
          <a href={DEMO_URL} target="_blank" rel="noopener" className={btnCls}>
            {d.open}
            <ExternalIcon />
          </a>
        </div>
        <figure className={`mt-12 overflow-hidden rounded-xl border border-input bg-background ${SHADOW}`}>
          <figcaption className={capCls}>
            <span className="size-2 rounded-full bg-kind-user" aria-hidden="true" />
            <span className="truncate">npx @rivus/estela build --out-dir demo → demo/index.html</span>
          </figcaption>
          {active ? (
            <iframe
              src={DEMO_URL}
              title={d.frame}
              loading="lazy"
              className="hidden h-[min(760px,78vh)] w-full md:block"
            />
          ) : (
            <div className="hidden h-[min(760px,78vh)] w-full bg-background md:block" aria-hidden="true" />
          )}
          <p className="p-6 text-muted-foreground md:hidden">{d.small}</p>
        </figure>
      </div>
    </section>
  )
}

export function Commands({ t, headingId }: P) {
  const rowCls = 'grid gap-1.5 px-5 py-4 md:grid-cols-[minmax(0,1.15fr)_1fr] md:items-baseline md:gap-6'
  return (
    <section aria-labelledby={headingId} className={WRAP}>
      <div className={SPLIT}>
        <SectionHeading id={headingId} eyebrow={t.commands.eyebrow} title={t.commands.title} lead={t.commands.lead} />
        <dl className="divide-y divide-border self-start rounded-xl border border-border bg-secondary">
          {t.commands.rows.map(r => (
            <div key={r.command} className={rowCls}>
              <dt className="font-mono text-[13px] break-all text-foreground">
                <span className="mr-2 text-subtle select-none" aria-hidden="true">
                  $
                </span>
                {r.command}
              </dt>
              <dd className="text-[14px] text-muted-foreground">{r.what}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

export function Elsewhere({ t, headingId }: P) {
  const codeCls =
    'mt-6 block truncate rounded-md border border-border bg-secondary px-3 py-2 font-mono text-[12.5px] text-foreground'
  return (
    <section aria-labelledby={headingId} className="mx-auto max-w-[1240px] px-5 pb-24 md:px-8 md:pb-32">
      <SectionHeading id={headingId} eyebrow={t.elsewhere.eyebrow} title={t.elsewhere.title} />
      <div className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {t.elsewhere.items.map(item => (
          <article key={item.name} className="flex flex-col rounded-xl border border-border p-6">
            <h3 className="text-[19px] font-semibold tracking-[-0.015em]">{item.name}</h3>
            <p className="mt-3 flex-1 leading-relaxed text-muted-foreground">{item.body}</p>
            <code className={codeCls}>{item.command}</code>
          </article>
        ))}
      </div>
    </section>
  )
}

export function AgentsGrid({ t, sectionId, headingId }: P) {
  const gridCls =
    'mt-12 grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4'
  const noteCls =
    'flex flex-col justify-end bg-background p-5 text-[13px] leading-relaxed text-muted-foreground sm:col-span-2 lg:col-span-2'
  return (
    <section aria-labelledby={headingId} id={sectionId} className="border-y border-border bg-secondary">
      <div className={WRAP}>
        <SectionHeading id={headingId} eyebrow={t.agents.eyebrow} title={t.agents.title} lead={t.agents.lead} />
        <ul className={gridCls}>
          {AGENTS.map(a => (
            <li key={a.id} className="flex min-h-[148px] flex-col bg-background p-5">
              <div className="flex items-center gap-2.5">
                <span
                  className="size-2.5 rounded-[3px]"
                  style={{ background: `var(--agent-${a.id})` }}
                  aria-hidden="true"
                />
                <span className="font-semibold">{a.name}</span>
              </div>
              <div className="mt-4 space-y-1">
                {a.paths.map(p => (
                  <code key={p} className="block font-mono text-[12px] text-muted-foreground">
                    {p.split('/').map((part, i) => (
                      <Fragment key={`${i}-${part}`}>
                        {i > 0 ? (
                          <>
                            /<wbr />
                          </>
                        ) : null}
                        {part}
                      </Fragment>
                    ))}
                  </code>
                ))}
              </div>
              <code className="mt-auto pt-4 font-mono text-[11px] text-muted-foreground">
                {a.home.map(e => `$${e}`).join(', ')}
              </code>
            </li>
          ))}
          <li className={noteCls}>{t.agents.grok}</li>
        </ul>
      </div>
    </section>
  )
}

export function Privacy({ t, sectionId, headingId }: P) {
  return (
    <section aria-labelledby={headingId} id={sectionId} className={WRAP}>
      <div className={SPLIT}>
        <SectionHeading id={headingId} eyebrow={t.privacy.eyebrow} title={t.privacy.title} />
        <ol className="grid gap-x-10 sm:grid-cols-2">
          {t.privacy.items.map((item, i) => (
            <li key={item.title} className="border-t border-border py-6">
              <span className="font-mono text-[12px] text-subtle">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="mt-2 text-[17px] font-semibold">{item.title}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

export function DocsLinks({ locale = 'en', t, sectionId, headingId }: P) {
  const arrowCls = 'text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-foreground'
  return (
    <section aria-labelledby={headingId} id={sectionId} className="border-t border-border">
      <div className={`${SPLIT} ${WRAP}`}>
        <div>
          <SectionHeading id={headingId} eyebrow={t.docs.eyebrow} title={t.docs.title} />
          <div className="mt-8">
            <InstallCommand t={t} />
          </div>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {t.docs.links.map(link => {
            const splat = SPLATS[link.id]
            const body = (
              <>
                <span className="flex items-center justify-between font-semibold">
                  {link.label}
                  <ArrowRightIcon className={arrowCls} />
                </span>
                <span className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{link.body}</span>
              </>
            )
            return (
              <li key={link.id}>
                {splat ? (
                  <Link to="/docs/$/" params={{ _splat: splat }} className={DOC_CARD}>
                    {body}
                  </Link>
                ) : (
                  <a href={DOC_LINKS[link.id]?.[locale]} rel="noopener" className={DOC_CARD}>
                    {body}
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
