import { ExternalIcon } from "@/components/icons/external-icon.tsx";
import { buttonVariants } from "@/components/ui/button.tsx";
import { usePackageManager } from "@/lib/package-manager.ts";
import { rewritePmCommand } from "@/lib/pm-command.ts";
import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SHADOW, WRAP } from "./shared.ts";

const DEMO_URL = `${import.meta.env.BASE_URL}demo/`;
const DEMO_COMMAND = "npx @rivus/estela build --out-dir demo";

export function LiveDemo({ t, sectionId, headingId, active }: SectionProps) {
  const [pm] = usePackageManager();
  const d = t.demo;
  const capCls =
    "flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 font-mono text-[12px] text-muted-foreground";
  const btnCls = buttonVariants({ size: "lg", variant: "outline" });
  return (
    <section aria-labelledby={headingId} id={sectionId} className="border-y border-border bg-secondary">
      <div className={WRAP}>
        <div data-reveal="" className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading id={headingId} title={d.title} lead={d.lead} />
          <a href={DEMO_URL} target="_blank" rel="noopener" className={btnCls}>
            {d.open}
            <ExternalIcon />
          </a>
        </div>
        <figure
          data-reveal=""
          className={`mt-8 overflow-hidden rounded-xl border border-input bg-background md:mt-10 ${SHADOW}`}
        >
          <figcaption className={capCls}>
            <code className="text-foreground select-all">{rewritePmCommand(DEMO_COMMAND, pm)}</code>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-2.5 py-0.5 text-[11px] text-muted-foreground">
              <span>{d.outputLabel}</span>
              <code className="text-foreground">demo/index.html</code>
            </span>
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
