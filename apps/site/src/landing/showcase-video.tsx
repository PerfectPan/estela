import type { Dictionary } from '@/i18n/dictionary.en.ts'
import { SectionHeading } from './section-heading.tsx'

const MEDIA = `${import.meta.env.BASE_URL}media/`
const VIDEO_SRC = `${MEDIA}estela-showcase.mp4`
const POSTER_SRC = `${MEDIA}estela-showcase-poster.webp`

/**
 * The landing page prerenders both language trees and shows the one `html[lang]` names, before and after hydration.
 * Only the active tree mounts a `<video>`; the hidden one holds the poster as an image, so no player in a hidden
 * tree can keep playing after a language switch. `preload="none"` keeps the video off the wire until Play.
 */
export function ShowcaseVideo({
  t,
  sectionId,
  headingId,
  active,
}: {
  t: Dictionary
  sectionId: string
  headingId: string
  active: boolean
}) {
  const s = t.showcase
  return (
    <section aria-labelledby={headingId} id={sectionId} className="mx-auto max-w-[1240px] px-5 py-24 md:px-8 md:py-32">
      <SectionHeading id={headingId} eyebrow={s.eyebrow} title={s.title}>
        {s.lead}
      </SectionHeading>
      <figure className="mt-12 overflow-hidden rounded-xl border border-border bg-background shadow-[0_40px_120px_-40px_color-mix(in_srgb,var(--kind-request)_35%,transparent)]">
        {active ? (
          <video
            src={VIDEO_SRC}
            poster={POSTER_SRC}
            width={1920}
            height={1080}
            controls
            playsInline
            preload="none"
            aria-label={s.label}
            className="block aspect-video w-full"
          />
        ) : (
          <img
            src={POSTER_SRC}
            alt=""
            width={1920}
            height={1080}
            decoding="async"
            className="block aspect-video w-full"
          />
        )}
        <figcaption className="border-t border-border px-4 py-2.5 font-mono text-[12px] text-muted-foreground">
          {s.meta}
        </figcaption>
      </figure>
    </section>
  )
}
