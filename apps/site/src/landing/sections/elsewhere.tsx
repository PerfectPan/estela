import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon } from "@/components/icons/arrow-right-icon.tsx";
import { CopyCommandButton, type CopyStatus } from "../copy-command-button.tsx";
import { SectionHeading } from "../section-heading.tsx";
import type { SectionProps } from "./shared.ts";

export function Elsewhere({ t, headingId }: SectionProps) {
  const [statuses, setStatuses] = useState<Record<string, CopyStatus>>({});
  const setStatus = (command: string, status: CopyStatus) => setStatuses((prev) => ({ ...prev, [command]: status }));
  return (
    <section aria-labelledby={headingId} className="mx-auto max-w-[1240px] px-5 pb-24 md:px-8 md:pb-32">
      <SectionHeading id={headingId} title={t.elsewhere.title} />
      <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {t.elsewhere.items.map((item) => (
          <article key={item.id} className="flex min-w-0 flex-col rounded-xl border border-border p-6">
            <h3 className="text-[19px] font-semibold tracking-[-0.015em]">{item.name}</h3>
            <p className="mt-3 flex-1 leading-relaxed text-muted-foreground">{item.body}</p>
            {"commands" in item && item.commands ? (
              <div className="mt-6 space-y-2">
                {item.commands.map((cmd) => {
                  const status = statuses[cmd] ?? "idle";
                  const msg = status === "copied" ? t.hero.copied : status === "error" ? t.hero.copyFailed : "";
                  return (
                    <div key={cmd}>
                      <div className="flex items-center gap-2 rounded-md border border-border bg-secondary py-1 pr-1 pl-3">
                        <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[12.5px] whitespace-nowrap text-foreground select-all">
                          {cmd}
                        </code>
                        <CopyCommandButton
                          command={cmd}
                          labelPrefix={t.hero.copyCommandLabel}
                          copiedLabel={t.hero.copied}
                          className="size-8"
                          onStatusChange={(next) => setStatus(cmd, next)}
                        />
                      </div>
                      <p
                        role="status"
                        aria-live="polite"
                        className={status === "error" ? "mt-1 text-[12px] text-destructive" : "sr-only"}
                      >
                        {msg}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : "linkSplat" in item && item.linkSplat ? (
              <Link
                to="/docs/$/"
                params={{ _splat: item.linkSplat }}
                className="mt-6 inline-flex items-center gap-1.5 self-start text-[14px] font-medium text-link underline decoration-link/40 underline-offset-4 transition-colors hover:decoration-link"
              >
                {item.linkLabel}
                <ArrowRightIcon size={14} />
              </Link>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}
