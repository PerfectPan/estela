import type { ContextSlot, ContextSlotName } from "@rivus/estela-kernel";
import { cx } from "@/lib/format.ts";

// prettier-ignore
const SLOT_FILL: Record<ContextSlotName, string> = {
  system: 'bg-subtle', tools: 'bg-kind-tool', summary: 'bg-kind-reasoning', messages: 'bg-kind-request', currentTurn: 'bg-kind-user',
};

export const slotClass = (slot: Pick<ContextSlot, "name" | "status">, small = false): string =>
  slot.status === "unavailable"
    ? small
      ? "hatched hatched-small"
      : "hatched"
    : slot.status === "empty"
      ? "border border-input"
      : SLOT_FILL[slot.name];

/** Hidden from assistive technology: the text beside the swatch names the slot. */
export function SlotSwatch(props: { slot: Pick<ContextSlot, "name" | "status"> }) {
  return (
    <span class={cx("box-border size-[9px] shrink-0 rounded-[2px]", slotClass(props.slot, true))} aria-hidden="true" />
  );
}
