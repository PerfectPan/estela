import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SPLIT, WRAP } from "./shared.ts";

export function Commands({ t, headingId }: SectionProps) {
  const rowCls = "grid gap-1.5 px-5 py-4 md:grid-cols-[minmax(0,1.15fr)_1fr] md:items-baseline md:gap-6";
  return (
    <section aria-labelledby={headingId} className={WRAP}>
      <div className={SPLIT}>
        <SectionHeading id={headingId} eyebrow={t.commands.eyebrow} title={t.commands.title} lead={t.commands.lead} />
        <dl className="divide-y divide-border self-start rounded-xl border border-border bg-secondary">
          {t.commands.rows.map((r) => (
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
  );
}
