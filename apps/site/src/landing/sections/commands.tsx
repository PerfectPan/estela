import { useState } from "react";
import { CopyCommandButton, type CopyStatus } from "../copy-command-button.tsx";
import { SectionHeading } from "../section-heading.tsx";
import { type SectionProps, SPLIT, WRAP } from "./shared.ts";

export function Commands({ t, headingId }: SectionProps) {
  const [statuses, setStatuses] = useState<Record<string, CopyStatus>>({});
  const setStatus = (command: string, status: CopyStatus) => setStatuses((prev) => ({ ...prev, [command]: status }));
  return (
    <section aria-labelledby={headingId} className={WRAP}>
      <div className={SPLIT}>
        <div className="min-w-0">
          <SectionHeading id={headingId} title={t.commands.title} lead={t.commands.lead} />
          <p className="mt-4 text-[13px] text-muted-foreground">{t.commands.pathHint}</p>
        </div>
        <dl className="min-w-0 divide-y divide-border self-start rounded-xl border border-border bg-secondary">
          {t.commands.rows.map((r) => {
            const status = statuses[r.command] ?? "idle";
            const msg = status === "copied" ? t.hero.copied : status === "error" ? t.hero.copyFailed : "";
            return (
              <div key={r.command} className="px-4 py-3.5 md:px-5 md:py-4">
                <div className="flex items-center gap-2">
                  <dt className="min-w-0 flex-1 overflow-x-auto font-mono text-[13px] whitespace-nowrap text-foreground">
                    <span className="mr-2 text-subtle select-none" aria-hidden="true">
                      $
                    </span>
                    <code className="select-all">{r.command}</code>
                  </dt>
                  <CopyCommandButton
                    command={r.command}
                    labelPrefix={t.hero.copyCommandLabel}
                    copiedLabel={t.hero.copied}
                    onStatusChange={(next) => setStatus(r.command, next)}
                  />
                </div>
                <dd className="mt-1 text-[14px] text-muted-foreground">{r.what}</dd>
                <p
                  role="status"
                  aria-live="polite"
                  className={status === "error" ? "mt-1.5 text-[12px] text-destructive" : "sr-only"}
                >
                  {msg}
                </p>
              </div>
            );
          })}
        </dl>
      </div>
    </section>
  );
}
