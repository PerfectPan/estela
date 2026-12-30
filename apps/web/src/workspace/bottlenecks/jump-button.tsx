import type { projectBottlenecks, TraceEvent } from "@rivus/estela-kernel";
import type { JSX } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { translate as t } from "@/i18n/locale.ts";
import * as fmt from "@/lib/format.ts";
import { hasLedgerRow } from "../model/ledger-model.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";

export type Summary = ReturnType<typeof projectBottlenecks>;

const JUMP_CLS =
  "rounded-sm enabled:cursor-pointer enabled:underline enabled:decoration-dotted enabled:underline-offset-4 enabled:hover:text-link enabled:hover:decoration-solid focus-visible:outline-2 focus-visible:outline-link";

export function JumpButton(props: {
  state: WorkspaceState;
  event: () => TraceEvent;
  title: () => string;
  label?: () => string;
  body: () => JSX.Element;
  cls?: string;
}) {
  const ok = () => hasLedgerRow(props.state.model(), props.event());
  return (
    <Btn
      class={fmt.cx(JUMP_CLS, props.cls)}
      title={ok() ? props.title() : t("bottlenecks.noTarget")}
      aria-label={props.label ? (ok() ? props.label() : t("bottlenecks.noTarget")) : undefined}
      disabled={!ok()}
      onClick={() => props.state.revealEvent(props.event())}
    >
      {props.body()}
    </Btn>
  );
}
