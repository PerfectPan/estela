import { PACKAGE_MANAGERS, type PackageManager } from "@/lib/pm-command.ts";
import { cx } from "@/lib/cva.ts";

export function PackageManagerTabs({
  value,
  onChange,
  label,
  className
}: {
  value: PackageManager;
  onChange: (next: PackageManager) => void;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx("flex items-center gap-0.5 border-b border-border bg-secondary/80 px-2.5", className)}
    >
      {PACKAGE_MANAGERS.map((pm) => {
        const active = pm === value;
        return (
          <button
            key={pm}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(pm)}
            className={cx(
              "relative cursor-pointer px-2 py-1.5 font-mono text-[12px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              active ? "text-link" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {pm}
            {active ? (
              <span aria-hidden="true" className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-full bg-link" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
