import type { ComparedReading, SessionComparison } from "@rivus/estela-kernel";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { byteCount, dash, failureRate, interval, num, points, tps, usd } from "@/i18n/locale-format.ts";

export type FieldKey = keyof SessionComparison["totals"] | Exclude<keyof SessionComparison["tools"][number], "name">;

export const METRIC_COLS = ["a", "b", "delta"] as const;

export const TABLE_CLASSES = {
  head: "mb-[9px] flex flex-wrap items-center justify-between gap-2.5",
  title: "text-[16px] font-semibold leading-[1.35] tracking-[-0.01em]",
  note: "mt-2 text-[12px] leading-normal text-muted-foreground",
  small: "block font-sans text-[11.5px] leading-[1.4] text-muted-foreground max-[680px]:whitespace-normal",
  th: "border-b border-border p-2 font-normal align-top max-[680px]:px-1",
  tth: "border-b border-border px-2.5 py-[5px] font-normal align-top",
  td: "w-[22%] whitespace-nowrap border-b border-border p-2 align-top font-mono text-[12px] leading-[1.4] data-[column=delta]:bg-selection data-[missing=true]:text-muted-foreground max-[680px]:px-1",
  tdC: "whitespace-nowrap border-b border-border px-2.5 py-[5px] align-top font-mono text-[12px] leading-[1.4] data-[missing=true]:text-muted-foreground",
  toolName:
    "w-[20%] break-words border-b border-border px-2.5 py-[5px] text-left align-top font-mono text-[12.5px] font-medium leading-[1.45]"
} as const;

export const tableHead = (title: string, note: string, basis?: string) => (
  <div class={TABLE_CLASSES.head}>
    <h2 class={TABLE_CLASSES.title}>{title}</h2>
    <span class="text-[12px] text-muted-foreground" title={basis}>
      {note}
    </span>
  </div>
);

const amount = (key: FieldKey, v: number, delta: boolean): string =>
  key === "bytes"
    ? byteCount(v)
    : key === "usd"
      ? usd(v)
      : key === "cache" || key === "failureRate"
        ? delta
          ? c("points", { value: points(v) })
          : failureRate(v)
        : key === "duration" || key === "elapsed"
          ? interval(v)
          : key === "speed"
            ? tps(v)
            : num(v);

export function valueCell(
  field: FieldKey,
  metric: ComparedReading,
  column: "a" | "b" | "delta",
  basis?: () => string | undefined,
  compact?: boolean
) {
  const item = column === "delta" ? undefined : metric[column];
  const val = column === "delta" ? metric.delta : item && item.status !== "unavailable" ? item.value : undefined;
  const text = () =>
    val === undefined
      ? dash()
      : (column === "delta" && val !== 0 ? (val > 0 ? "+" : "−") : "") +
        amount(field, Math.abs(val), column === "delta") +
        (item?.status === "partial" && item.shortened ? "*" : "");
  const note = () => {
    const partial = item && item.status !== "complete" ? item.partial : undefined;
    if (!partial) {
      return;
    }
    return field === "usd"
      ? c("unpriced", { count: num(partial.total - partial.recorded), total: num(partial.total) })
      : val !== undefined
        ? c("coverage", { count: num(partial.recorded), total: num(partial.total) })
        : undefined;
  };
  return (
    <td data-missing={val === undefined} data-column={column} class={compact ? TABLE_CLASSES.tdC : TABLE_CLASSES.td}>
      {text()}
      {val !== undefined && basis?.() && <small class={TABLE_CLASSES.small}> {basis()}</small>}
      {note() && <small class={TABLE_CLASSES.small}> {note()}</small>}
    </td>
  );
}
