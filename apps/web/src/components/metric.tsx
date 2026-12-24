import { cx } from "@/lib/format.ts";
import { Icon } from "./icon.tsx";

const TONE = { default: "text-foreground", muted: "text-muted-foreground", failed: "text-destructive" } as const;
const S = {
  val: "m-0 flex items-center gap-1.5 font-mono text-[15px] font-medium whitespace-nowrap",
  valC: "m-0 flex items-center gap-1 font-mono text-[12.5px] font-medium whitespace-nowrap tabular-nums",
  lbl: "text-[11.5px] whitespace-nowrap text-subtle"
} as const;

export function Metric(props: {
  value: string;
  label: string;
  tone?: keyof typeof TONE;
  term?: boolean;
  compact?: boolean;
  title?: string;
  testId?: string;
}) {
  const tone = () => props.tone ?? "default";
  const cls = () => cx(props.compact ? S.valC : S.val, TONE[tone()]);
  const body = () => (
    <>
      {tone() === "failed" && <Icon name="warning" />}
      {props.value}
    </>
  );
  const wrap = () =>
    props.term
      ? props.compact
        ? "flex flex-row-reverse items-baseline gap-1.5 whitespace-nowrap"
        : "flex flex-col-reverse gap-[3px]"
      : "flex flex-col gap-[3px]";
  return (
    <div class={wrap()} title={props.title} data-testid={props.testId}>
      {props.term ? (
        <>
          <dt class={S.lbl}>{props.label}</dt>
          <dd class={cls()}>{body()}</dd>
        </>
      ) : (
        <>
          <span class={cls()}>{body()}</span>
          <span class={S.lbl}>{props.label}</span>
        </>
      )}
    </div>
  );
}
