import type { Dictionary } from "@/i18n/dictionary.en.ts";
import { cx } from "@/lib/cva.ts";
import { sessionShape } from "@/scene/session-shape.ts";
import { AnswerFigure } from "./figures/answer-figure.tsx";
import { SectionHeading } from "./section-heading.tsx";

const CARD_CLS =
  "group flex flex-col overflow-hidden rounded-xl border border-border bg-secondary transition-colors hover:border-input";

export function Answers({ t, sectionId, headingId }: { t: Dictionary; sectionId: string; headingId: string }) {
  const shape = sessionShape();
  return (
    <section aria-labelledby={headingId} id={sectionId} className="mx-auto max-w-[1240px] px-5 py-24 md:px-8 md:py-32">
      <SectionHeading id={headingId} eyebrow={t.answers.eyebrow} title={t.answers.title} />
      <div className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {t.answers.items.map((item, i) => {
          const wide = i === 0 || i === t.answers.items.length - 1;
          const box = cx(
            "flex items-center border-b border-border bg-background/50 p-6 md:p-8",
            wide && "md:w-[46%] md:border-r md:border-b-0 lg:w-[40%]"
          );
          const h3 = cx("font-semibold tracking-[-0.015em]", wide ? "text-[24px] md:text-[28px]" : "text-[19px]");
          return (
            <article key={item.id} className={cx(CARD_CLS, wide && "md:col-span-2 md:flex-row lg:col-span-3")}>
              <div className={box}>
                <div className="flex aspect-[16/7] w-full flex-col justify-center">
                  <AnswerFigure id={item.id} shape={shape} t={t} />
                </div>
              </div>
              <div className={cx("p-6 md:p-8", wide && "md:flex md:flex-1 md:flex-col md:justify-center")}>
                <h3 className={h3}>{item.title}</h3>
                <p className="mt-3 leading-relaxed text-muted-foreground">{item.body}</p>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
