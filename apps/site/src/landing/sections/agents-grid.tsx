import { Fragment } from "react";
import { AGENTS } from "@/content/agents.ts";
import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, WRAP } from "./shared.ts";

export function AgentsGrid({ t, sectionId, headingId }: SectionProps) {
  const gridCls =
    "mt-12 grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4";
  const noteCls =
    "flex flex-col justify-end bg-background p-5 text-[13px] leading-relaxed text-muted-foreground sm:col-span-2 lg:col-span-2";
  return (
    <section aria-labelledby={headingId} id={sectionId} className="border-y border-border bg-secondary">
      <div className={WRAP}>
        <SectionHeading id={headingId} eyebrow={t.agents.eyebrow} title={t.agents.title} lead={t.agents.lead} />
        <ul className={gridCls}>
          {AGENTS.map((a) => (
            <li key={a.id} className="flex min-h-[148px] flex-col bg-background p-5">
              <div className="flex items-center gap-2.5">
                <span
                  className="size-2.5 rounded-[3px]"
                  style={{ background: `var(--agent-${a.id})` }}
                  aria-hidden="true"
                />
                <span className="font-semibold">{a.name}</span>
              </div>
              <div className="mt-4 space-y-1">
                {a.paths.map((p) => (
                  <code key={p} className="block font-mono text-[12px] text-muted-foreground">
                    {p.split("/").map((part, i) => (
                      <Fragment key={`${i}-${part}`}>
                        {i > 0 ? (
                          <>
                            /<wbr />
                          </>
                        ) : null}
                        {part}
                      </Fragment>
                    ))}
                  </code>
                ))}
              </div>
              <code className="mt-auto pt-4 font-mono text-[11px] text-muted-foreground">
                {a.home.map((e) => `$${e}`).join(", ")}
              </code>
            </li>
          ))}
          <li className={noteCls}>{t.agents.grok}</li>
        </ul>
      </div>
    </section>
  );
}
