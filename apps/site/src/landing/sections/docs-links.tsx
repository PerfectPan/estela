import { Link } from "@tanstack/react-router";
import { ArrowRightIcon } from "@/components/icons/arrow-right-icon.tsx";
import { DOC_LINKS } from "@/content/links.ts";
import { InstallCommand } from "../install-command.tsx";
import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SPLIT, WRAP } from "./shared.ts";

const SPLATS: Record<string, string> = {
  guide: "guide",
  reference: "reference/public-interface",
  architecture: "architecture/overview",
  design: "design"
};
const DOC_CARD =
  "group flex h-full flex-col rounded-xl border border-border p-5 transition-colors hover:border-input hover:bg-secondary";

export function DocsLinks({ locale = "en", t, sectionId, headingId }: SectionProps) {
  const arrowCls = "text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-foreground";
  return (
    <section aria-labelledby={headingId} id={sectionId} className="border-t border-border">
      <div className={`${SPLIT} ${WRAP}`}>
        <div>
          <SectionHeading id={headingId} eyebrow={t.docs.eyebrow} title={t.docs.title} />
          <div className="mt-8">
            <InstallCommand t={t} />
          </div>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {t.docs.links.map((link) => {
            const splat = SPLATS[link.id];
            const body = (
              <>
                <span className="flex items-center justify-between font-semibold">
                  {link.label}
                  <ArrowRightIcon className={arrowCls} />
                </span>
                <span className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{link.body}</span>
              </>
            );
            return (
              <li key={link.id}>
                {splat ? (
                  <Link to="/docs/$/" params={{ _splat: splat }} className={DOC_CARD}>
                    {body}
                  </Link>
                ) : (
                  <a href={DOC_LINKS[link.id]?.[locale]} rel="noopener" className={DOC_CARD}>
                    {body}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
