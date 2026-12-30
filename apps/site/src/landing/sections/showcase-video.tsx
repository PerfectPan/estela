import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SHADOW, WRAP } from "./shared.ts";

const BASE = import.meta.env.BASE_URL;
const VIDEO_SRC = `${BASE}media/estela-showcase.mp4`;
const POSTER_SRC = `${BASE}media/estela-showcase-poster.webp`;
const MEDIA_DIMS = { width: 1920, height: 1080, className: "block aspect-video w-full" } as const;

export function ShowcaseVideo({ t, sectionId, headingId, active }: SectionProps) {
  const s = t.showcase;
  const videoProps = {
    src: VIDEO_SRC,
    poster: POSTER_SRC,
    controls: true,
    playsInline: true,
    preload: "none"
  } as const;
  const capCls = "border-t border-border bg-secondary px-4 py-2.5 text-[13px] text-muted-foreground";
  return (
    <section aria-labelledby={headingId} id={sectionId} className={WRAP}>
      <div data-reveal="">
        <SectionHeading id={headingId} title={s.title} lead={s.lead} />
      </div>
      <figure
        data-reveal=""
        className={`mt-8 overflow-hidden rounded-xl border border-input bg-secondary md:mt-10 ${SHADOW}`}
      >
        <div className="relative ring-1 ring-black/10 ring-inset dark:ring-white/10">
          {active ? (
            <video aria-label={s.label} {...videoProps} {...MEDIA_DIMS} />
          ) : (
            <img src={POSTER_SRC} alt="" decoding="async" {...MEDIA_DIMS} />
          )}
        </div>
        <figcaption className={capCls}>{s.meta}</figcaption>
      </figure>
    </section>
  );
}
