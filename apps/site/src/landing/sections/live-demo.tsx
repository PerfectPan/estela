import { ExternalIcon } from "@/components/icons/external-icon.tsx";
import { buttonVariants } from "@/components/ui/button.tsx";
import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SHADOW, WRAP } from "./shared.ts";

const DEMO_URL = `${import.meta.env.BASE_URL}demo/`;

export function LiveDemo({ t, sectionId, headingId, active }: SectionProps) {
  const d = t.demo;
  const capCls = "flex h-10 items-center gap-3 border-b border-border px-4 font-mono text-[12px] text-muted-foreground";
  const btnCls = buttonVariants({ size: "lg", variant: "outline" });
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
  );
}
