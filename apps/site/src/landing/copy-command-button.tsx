import { useEffect, useRef, useState } from "react";
import { CheckIcon } from "@/components/icons/check-icon.tsx";
import { CopyIcon } from "@/components/icons/copy-icon.tsx";
import { Button } from "@/components/ui/button.tsx";
import { cx } from "@/lib/cva.ts";

export type CopyStatus = "idle" | "copied" | "error";

type CopyCommandButtonProps = {
  command: string;
  labelPrefix: string;
  copiedLabel: string;
  className?: string;
  onStatusChange?: (status: CopyStatus) => void;
};

export function CopyCommandButton({
  command,
  labelPrefix,
  copiedLabel,
  className,
  onStatusChange
}: CopyCommandButtonProps) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const update = (next: CopyStatus) => {
    setStatus(next);
    onStatusRef.current?.(next);
  };

  const scheduleReset = (ms: number) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => update("idle"), ms);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      update("copied");
      scheduleReset(1800);
    } catch {
      update("error");
      scheduleReset(3200);
    }
  };

  const ariaLabel = status === "copied" ? `${copiedLabel}: ${command}` : `${labelPrefix} ${command}`;
  const copied = status === "copied";
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cx("relative size-9 shrink-0", className)}
      onClick={copy}
      aria-label={ariaLabel}
    >
      <CopyIcon className={cx("copy-glyph absolute", copied ? "scale-90 opacity-0" : "scale-100 opacity-100")} />
      <CheckIcon
        className={cx("copy-glyph absolute text-kind-user", copied ? "scale-100 opacity-100" : "scale-90 opacity-0")}
      />
    </Button>
  );
}
