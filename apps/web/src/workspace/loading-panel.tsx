import { bytes } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";

const BAR_CLS = "h-1.5 overflow-hidden rounded-full bg-muted shadow-[inset_0_0_0_1px_var(--border)]";

export function LoadingPanel(props: { bytesRead: number; totalBytes: number }) {
  const det = () => props.totalBytes > 0;
  const ratio = () => (det() ? Math.min(1, props.bytesRead / props.totalBytes) : 0);
  const label = () =>
    !det()
      ? t("common.loading")
      : props.bytesRead >= props.totalBytes
        ? t("workspace.preparing")
        : t("workspace.bytesOf", {
            read: bytes(props.bytesRead),
            total: bytes(props.totalBytes)
          });
  return (
    <div class="grid flex-1 place-items-center px-6" data-testid="loading">
      <div class="flex w-[360px] max-w-full flex-col gap-3">
        <span class="text-[15px] font-semibold text-foreground">{t("workspace.opening")}</span>
        <div
          class={BAR_CLS}
          role="progressbar"
          aria-label={t("workspace.opening")}
          aria-valuemin={det() ? 0 : undefined}
          aria-valuemax={det() ? 100 : undefined}
          aria-valuenow={det() ? Math.round(ratio() * 100) : undefined}
        >
          {det() ? (
            <div
              class="h-full rounded-full bg-kind-request transition-[width] duration-150"
              style={{ width: `${ratio() * 100}%` }}
            />
          ) : (
            <div class="loading-indeterminate h-full w-2/5 rounded-full bg-kind-request" />
          )}
        </div>
        <span class="font-mono text-[12px] text-muted-foreground">{label()}</span>
      </div>
    </div>
  );
}
