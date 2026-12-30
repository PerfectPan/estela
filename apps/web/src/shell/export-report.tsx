import { REPORT_MAX_BYTES, REPORT_MAX_EVENTS, type ExportReportResult } from "@rivus/estela-core";
import { createSignal, Show } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { bytes, num } from "@/i18n/locale-format.ts";
import { locale, translate as t } from "@/i18n/locale.ts";
import { messageOf } from "@/lib/event-text.ts";
import { elRef } from "@/lib/format.ts";
import { scopedClient } from "./client.ts";

type ExportState =
  | { status: "idle" }
  | { status: "writing" }
  | { status: "done"; result: ExportReportResult }
  | { status: "error"; reason: string };
const S = {
  trigger:
    "flex h-8 shrink-0 items-center gap-[7px] rounded-lg border border-input px-2 text-[13px] whitespace-nowrap text-foreground hover:bg-accent sm:px-3",
  dialog:
    "m-auto w-full max-w-[520px] rounded-xl border border-border bg-secondary p-0 text-[13px] text-foreground shadow-lg backdrop:bg-background/80",
  cancel: "rounded-md border border-input px-3 py-1.5 text-[13px] text-foreground hover:bg-accent",
  confirm:
    "rounded-md bg-primary px-3 py-1.5 text-[13px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60",
  path: "font-mono text-[12px] break-all text-foreground select-all"
} as const;

export function ExportReport(props: { traceId: string }) {
  const [open, setOpen] = createSignal(false);
  const [state, setState] = createSignal<ExportState>({ status: "idle" });
  const [confirm, trigger, dialog] = [
    elRef<HTMLButtonElement>(),
    elRef<HTMLButtonElement>(),
    elRef<HTMLDialogElement>()
  ];

  function show(): void {
    if (state().status !== "writing") {
      setState({ status: "idle" });
    }
    setOpen(true);
    queueMicrotask(() => {
      if (dialog.el && !dialog.el.open) {
        dialog.el.showModal();
      }
      confirm.el?.focus();
    });
  }
  function hide(): void {
    if (dialog.el?.open) {
      dialog.el.close();
    }
    setOpen(false);
    trigger.el?.focus();
  }
  async function run(): Promise<void> {
    setState({ status: "writing" });
    try {
      const result = await (
        await scopedClient()
      ).rpc.call("export-report", { traceId: props.traceId, locale: locale() });
      setState({ status: "done", result });
      dialog.el?.querySelector<HTMLElement>("button")?.focus();
    } catch (error) {
      setState({ status: "error", reason: messageOf(error) });
      confirm.el?.focus();
    }
  }
  const renderStatus = () => {
    const s = state();
    if (s.status === "writing") {
      return (
        <p class="m-0 text-muted-foreground" role="status">
          {t("report.writing")}
        </p>
      );
    }
    if (s.status === "done") {
      return (
        <div class="flex flex-col gap-1" role="status" data-testid="export-written">
          <span class="text-foreground">{t("report.written")}</span>
          <code class={S.path} data-testid="export-path">
            {s.result.path}
          </code>
          <span class="text-muted-foreground">
            {t("report.writtenDetail", { included: num(s.result.included), total: num(s.result.total) })}
          </span>
        </div>
      );
    }
    return s.status === "error" ? (
      <p class="m-0 text-destructive" role="alert">
        {t("report.failed", { reason: s.reason })}
      </p>
    ) : null;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      hide();
      return;
    }
    if (e.key !== "Tab" || !dialog.el) {
      return;
    }
    const focusable = [
      ...dialog.el.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')
    ];
    if (focusable.length === 0) {
      return;
    }
    const [first, last, active] = [focusable[0]!, focusable.at(-1)!, document.activeElement];
    const inside = active instanceof HTMLElement && focusable.includes(active);
    if (e.shiftKey && (active === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <>
      <Btn ref={trigger.set} class={S.trigger} aria-haspopup="dialog" data-testid="export-report" onClick={show}>
        <Icon name="export" />
        <span class="sr-only sm:not-sr-only">{t("report.export")}</span>
      </Btn>
      <Show when={open()}>
        <dialog
          ref={dialog.set}
          aria-modal="true"
          aria-labelledby="export-title"
          class={S.dialog}
          data-testid="export-dialog"
          onCancel={(e) => (e.preventDefault(), hide())}
          onKeyDown={onKey}
          onClick={(e) => e.target === e.currentTarget && hide()}
        >
          <div class="flex flex-col gap-3 p-5">
            <h2 id="export-title" class="m-0 text-[15px] font-semibold text-foreground">
              {t("report.dialogTitle")}
            </h2>
            <p class="m-0 text-muted-foreground">{t("report.dialogBody")}</p>
            <p class="m-0 font-medium text-foreground">{t("report.dialogKeeps")}</p>
            <p class="m-0 text-muted-foreground">
              {t("report.dialogLimit", { events: num(REPORT_MAX_EVENTS), size: bytes(REPORT_MAX_BYTES) })}
            </p>
            {renderStatus()}
            <div class="flex justify-end gap-2 pt-1">
              <Btn class={S.cancel} onClick={hide}>
                {t(state().status === "done" ? "report.close" : "report.cancel")}
              </Btn>
              {state().status !== "done" && (
                <Btn
                  ref={confirm.set}
                  class={S.confirm}
                  disabled={state().status === "writing"}
                  data-testid="export-confirm"
                  onClick={() => void run()}
                >
                  {t("report.confirm")}
                </Btn>
              )}
            </div>
          </div>
        </dialog>
      </Show>
    </>
  );
}
