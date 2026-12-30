import { useState } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import { INSTALL_COMMAND } from "@/content/links.ts";
import { usePackageManager } from "@/lib/package-manager.ts";
import { rewritePmCommand } from "@/lib/pm-command.ts";
import { CopyCommandButton, type CopyStatus } from "./copy-command-button.tsx";
import { PackageManagerTabs } from "./package-manager-tabs.tsx";

const CMD_CARD =
  "overflow-hidden rounded-lg border border-input bg-muted shadow-[0_1px_0_0_color-mix(in_srgb,var(--foreground)_4%,transparent)_inset]";

export function InstallCommand({ t }: { t: Dictionary }) {
  const [pm, setPm] = usePackageManager();
  const [status, setStatus] = useState<CopyStatus>("idle");
  const command = rewritePmCommand(INSTALL_COMMAND, pm);
  const liveMessage = status === "copied" ? t.hero.copied : status === "error" ? t.hero.copyFailed : "";
  return (
    <div className="w-full max-w-[420px]">
      <div className={CMD_CARD}>
        <PackageManagerTabs
          value={pm}
          onChange={(next) => {
            setPm(next);
            setStatus("idle");
          }}
          label={t.hero.packageManagerLabel}
        />
        <div className="flex h-12 items-center pr-1.5 pl-4 font-mono text-[14px]">
          <span className="mr-3 text-subtle select-none" aria-hidden="true">
            $
          </span>
          <code className="flex-1 truncate select-all">{command}</code>
          <CopyCommandButton
            command={command}
            labelPrefix={t.hero.copyCommandLabel}
            copiedLabel={t.hero.copied}
            onStatusChange={setStatus}
          />
        </div>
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
