import { useEffect, useRef, useState } from "react";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import { CheckIcon } from "@/components/icons/check-icon.tsx";
import { CopyIcon } from "@/components/icons/copy-icon.tsx";
import { Button } from "@/components/ui/button.tsx";
import { INSTALL_COMMAND } from "@/content/links.ts";

const CMD_BOX =
  "flex h-12 w-full max-w-[420px] items-center rounded-lg border border-input bg-muted pr-1.5 pl-4 font-mono text-[14px] shadow-[0_1px_0_0_color-mix(in_srgb,var(--foreground)_4%,transparent)_inset]";

export function InstallCommand({ t }: { t: Dictionary }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const scheduleReset = (ms: number) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setStatus("idle"), ms);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_COMMAND);
      setStatus("copied");
      scheduleReset(1800);
    } catch {
      setStatus("error");
      scheduleReset(2600);
    }
  };
  const liveMessage = status === "copied" ? t.hero.copied : status === "error" ? t.hero.copyFailed : "";
  return (
    <div className="w-full max-w-[420px]">
      <div className={CMD_BOX}>
        <span className="mr-3 text-subtle select-none" aria-hidden="true">
          $
        </span>
        <code className="flex-1 truncate select-all">{INSTALL_COMMAND}</code>
        <Button variant="ghost" size="icon" className="size-9" onClick={copy} aria-label={t.hero.copy}>
          {status === "copied" ? <CheckIcon className="text-kind-user" /> : <CopyIcon />}
        </Button>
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
