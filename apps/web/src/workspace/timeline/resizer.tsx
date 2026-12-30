import { translate as t } from "@/i18n/locale.ts";

export function Resizer(props: {
  resizing: boolean;
  valueNow: number;
  valueMax: number;
  onPointerDown: (e: PointerEvent) => void;
  onDblClick: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={t("timeline.resize")}
      aria-valuemin={96}
      aria-valuemax={props.valueMax}
      aria-valuenow={Math.round(props.valueNow)}
      tabIndex={0}
      data-testid="timeline-resizer"
      class="group absolute inset-x-0 -bottom-[3px] z-10 flex h-1.5 cursor-ns-resize touch-none items-center justify-center outline-none select-none hover:bg-kind-request/20 focus-visible:bg-kind-request/25"
      classList={{ "bg-kind-request/30": props.resizing }}
      onPointerDown={props.onPointerDown}
      onDblClick={props.onDblClick}
      onKeyDown={props.onKeyDown}
    >
      <span
        class="h-[3px] w-8 rounded-full bg-input transition-colors group-hover:bg-kind-request"
        aria-hidden="true"
      />
    </div>
  );
}
