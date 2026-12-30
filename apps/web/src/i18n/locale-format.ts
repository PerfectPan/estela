import * as fmt from "@/lib/format.ts";
import { locale, plural, translate as t, type MessageKey } from "./locale.ts";

/** The text shown where the log records no value. */
export const dash = () => t("common.dash");

// The formatters in `lib/format.ts` take the locale explicitly; these bind the active one.
export const num = (v: number) => fmt.formatNumber(v, locale());
export const numOpt = (v: number | undefined) => (v === undefined ? dash() : num(v));
export const dur = (ms: number) => fmt.formatDuration(ms, locale());
const interval = (ms: number) => fmt.formatInterval(ms, locale());
export const fmtSpan = (ms: number) => (ms >= 60_000 ? dur(ms) : interval(ms));
export const usd = (v: number) => fmt.formatUsd(v, locale());
export const tps = (v: number) => fmt.formatTokensPerSecond(v, locale());
export const bytes = (n: number) => fmt.formatBytes(n, locale());
export const byteCount = (n: number) => fmt.formatByteCount(n, locale());
export const failureRate = (r: number) => fmt.formatFailureRate(r, locale());
export const percent = (r: number) => fmt.formatPercent(r, locale());
export const points = (r: number) => fmt.formatPoints(r, locale());
export const startText = (ts: number) => fmt.formatStart(ts, locale());
export const when = (ts: number) => fmt.formatWhen(ts, locale());
/** `plural` with the count formatted in the active locale. */
export const countText = (n: number, one: MessageKey, many: MessageKey) => plural(n, one, many, num(n));
