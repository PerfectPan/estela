import { translate as t } from "@/i18n/locale.ts";
import type { RowKind } from "@/workspace/model/ledger-model.ts";
import { KindSquare } from "./kind-square.tsx";

export function KindMark(props: { kind: RowKind }) {
  return (
    <span class="flex w-[86px] shrink-0 items-center gap-[7px]">
      <KindSquare kind={props.kind} />
      <span class="kind-label truncate text-muted-foreground">{t(`common.kinds.${props.kind}`)}</span>
    </span>
  );
}
