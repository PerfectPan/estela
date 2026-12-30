import { Link } from "@tanstack/react-router";
import { ArrowRightIcon } from "@/components/icons/arrow-right-icon.tsx";
import { ExternalIcon } from "@/components/icons/external-icon.tsx";
import { CONTRIBUTING_URL } from "@/content/links.ts";
import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SPLIT, WRAP } from "./shared.ts";

const DOC_CARD =
  "group flex h-full flex-col rounded-xl border border-border p-5 transition-colors hover:border-input hover:bg-secondary";

export function DocsLinks({ t, sectionId, headingId }: SectionProps) {
  const arrowCls = "text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-foreground";
  return (
    <section aria-labelledby={headingId} id={sectionId} className="border-t border-border">
      <div className={`${SPLIT} ${WRAP}`}>
        <div>
          <SectionHeading id={headingId} title={t.docs.title} />
          <a
            href={CONTRIBUTING_URL}
            rel="noopener"
            className="mt-6 inline-flex items-center gap-1.5 text-[14px] text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground"
          >
            {t.docs.contributingLabel}
            <ExternalIcon size={14} />
          </a>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2">
          {t.docs.links.map((link) => (
            <li key={link.id}>
              <Link to="/docs/$/" params={{ _splat: link.splat }} className={DOC_CARD}>
                <span className="flex items-center justify-between font-semibold">
                  {link.label}
                  <ArrowRightIcon className={arrowCls} />
                </span>
                <span className="mt-2 text-[14px] leading-relaxed text-muted-foreground">{link.body}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
