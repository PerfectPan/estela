import { createSignal, Show } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { connectionLost } from "@/shell/client.ts";
import { isCatalogId } from "@/shell/router.ts";
import type { PickerCatalog } from "@/shell/session-store.ts";
import { ACTION_BUTTON, SessionPicker } from "./session-picker.tsx";

export function CompareButton(props: { traceId: string; catalog?: PickerCatalog; disabled?: boolean }) {
  const [first, setFirst] = createSignal<string>();
  return (
    <>
      <Btn
        class={ACTION_BUTTON}
        aria-haspopup="dialog"
        disabled={props.disabled || !isCatalogId(props.traceId) || connectionLost()}
        onClick={() => setFirst(props.traceId)}
      >
        {c("title")}
      </Btn>
      <Show when={first()}>
        {(id) => <SessionPicker ids={[id()]} side="B" catalog={props.catalog} onClose={() => setFirst(undefined)} />}
      </Show>
    </>
  );
}
