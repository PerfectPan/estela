import { SectionHeading } from "../section-heading.tsx";
import type { SectionProps } from "./shared.ts";

export function Elsewhere({ t, headingId }: SectionProps) {
  const codeCls =
    "mt-6 block overflow-x-auto whitespace-nowrap rounded-md border border-border bg-secondary px-3 py-2 font-mono text-[12.5px] text-foreground";
  return (
    <section aria-labelledby={headingId} className="mx-auto max-w-[1240px] px-5 pb-24 md:px-8 md:pb-32">
      <SectionHeading id={headingId} eyebrow={t.elsewhere.eyebrow} title={t.elsewhere.title} />
      <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {t.elsewhere.items.map((item) => (
          <article key={item.name} className="flex min-w-0 flex-col rounded-xl border border-border p-6">
            <h3 className="text-[19px] font-semibold tracking-[-0.015em]">{item.name}</h3>
            <p className="mt-3 flex-1 leading-relaxed text-muted-foreground">{item.body}</p>
            <code className={codeCls}>{item.command}</code>
          </article>
        ))}
      </div>
    </section>
  );
}
