import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SPLIT, WRAP } from "./shared.ts";

export function Privacy({ t, sectionId, headingId }: SectionProps) {
  return (
    <section aria-labelledby={headingId} id={sectionId} className={WRAP}>
      <div className={SPLIT}>
        <div data-reveal="">
          <SectionHeading id={headingId} title={t.privacy.title} />
        </div>
        <ul data-reveal="" className="grid gap-x-10 sm:grid-cols-2">
          {t.privacy.items.map((item) => (
            <li key={item.title} className="border-t border-border py-6">
              <h3 className="text-[17px] font-semibold">{item.title}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
