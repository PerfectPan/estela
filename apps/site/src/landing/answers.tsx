import type { Dictionary } from "@/i18n/dictionary.en.ts";
import { cx } from "@/lib/cva.ts";
import { sessionShape } from "@/scene/session-shape.ts";
import { AnswerFigure } from "./figures/answer-figure.tsx";
import { SectionHeading } from "./section-heading.tsx";

const CARD_CLS =
  "group card-lift flex flex-col overflow-hidden rounded-xl border border-border bg-secondary hover:border-input";

export function Answers({ t, sectionId, headingId }: { t: Dictionary; sectionId: string; headingId: string }) {
  const shape = sessionShape();
  return (
    <section aria-labelledby={headingId} id={sectionId} className="mx-auto max-w-[1240px] px-5 py-14 md:px-8 md:py-20">
      <div data-reveal="">
        <SectionHeading id={headingId} title={t.answers.title} />
      </div>
      <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {t.answers.items.map((item, i) => {
          const wide = i === 0 || i === t.answers.items.length - 1;
          const box = cx(
            "flex items-center border-b border-border bg-background/55 p-6 md:p-7",
            wide && "md:w-[46%] md:border-r md:border-b-0 lg:w-[42%]"
          );
          const h3 = cx("font-semibold tracking-[-0.015em]", wide ? "text-[24px] md:text-[28px]" : "text-[19px]");
          return (
            <article
              key={item.id}
              data-reveal={String(i % 3)}
              className={cx(CARD_CLS, wide && "md:col-span-2 md:flex-row lg:col-span-3")}
            >
              <div className={box}>
                <div className="flex min-h-[144px] w-full flex-col justify-center">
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
