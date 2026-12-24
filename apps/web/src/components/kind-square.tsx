import { cx } from "@/lib/format.ts";
import type { RowKind } from "@/workspace/model/ledger-model.ts";

// prettier-ignore
const MARK: Record<RowKind, string> = {
  user: 'bg-kind-user', request: 'bg-kind-request', tool: 'bg-kind-tool', reasoning: 'bg-kind-reasoning',
  subagent: 'bg-kind-subagent', reply: 'border border-subtle', system: 'bg-subtle', hook: 'bg-subtle',
  compaction: 'border border-foreground', unknown: 'border border-subtle border-dashed',
};

export function KindSquare(props: { kind: RowKind; size?: "row" | "title"; class?: string }) {
  const cls = () =>
    cx(
      "box-border shrink-0 rounded-[2px]",
      props.size === "title" ? "size-[9px]" : "size-[7px]",
      MARK[props.kind],
      props.class
    );
  return <span class={cls()} aria-hidden="true" />;
}
