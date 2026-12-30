import { useState } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import { INSTALL_COMMAND } from "@/content/links.ts";
import { CopyCommandButton, type CopyStatus } from "./copy-command-button.tsx";

const CMD_BOX =
  "flex h-12 w-full max-w-[420px] items-center rounded-lg border border-input bg-muted pr-1.5 pl-4 font-mono text-[14px] shadow-[0_1px_0_0_color-mix(in_srgb,var(--foreground)_4%,transparent)_inset]";

export function InstallCommand({ t }: { t: Dictionary }) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const liveMessage = status === "copied" ? t.hero.copied : status === "error" ? t.hero.copyFailed : "";
  return (
    <div className="w-full max-w-[420px]">
      <div className={CMD_BOX}>
        <span className="mr-3 text-subtle select-none" aria-hidden="true">
          $
        </span>
        <code className="flex-1 truncate select-all">{INSTALL_COMMAND}</code>
        <CopyCommandButton
          command={INSTALL_COMMAND}
          labelPrefix={t.hero.copyCommandLabel}
          copiedLabel={t.hero.copied}
          onStatusChange={setStatus}
        />
      </div>
      <p
        role="status"
        aria-live="polite"
        className={status === "error" ? "mt-2 text-[12px] text-destructive" : "sr-only"}
      >
        {liveMessage}
      </p>
    </div>
  );
}
