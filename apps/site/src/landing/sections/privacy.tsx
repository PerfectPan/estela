import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SPLIT, WRAP } from "./shared.ts";

export function Privacy({ t, sectionId, headingId }: SectionProps) {
  return (
    <section aria-labelledby={headingId} id={sectionId} className={WRAP}>
      <div className={SPLIT}>
        <SectionHeading id={headingId} eyebrow={t.privacy.eyebrow} title={t.privacy.title} />
        <ol className="grid gap-x-10 sm:grid-cols-2">
          {t.privacy.items.map((item, i) => (
            <li key={item.title} className="border-t border-border py-6">
              <span className="font-mono text-[12px] text-subtle">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="mt-2 text-[17px] font-semibold">{item.title}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{item.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
