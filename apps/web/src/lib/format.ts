export { twMerge as cx } from "tailwind-merge";

export function elRef<T>(): { el?: T; set: (v: T) => void } {
  const ref: { el?: T; set: (v: T) => void } = { set: (v) => void (ref.el = v) };
  return ref;
}

const startOfDay = (ts: number) => new Date(ts).setHours(0, 0, 0, 0);
const sameYear = (ts: number, now: number) => new Date(ts).getFullYear() === new Date(now).getFullYear();
const nf = (loc: string, opts: Intl.NumberFormatOptions, v: number) => new Intl.NumberFormat(loc, opts).format(v);
const dtf = (loc: string, opts: Intl.DateTimeFormatOptions, ts: number) =>
  new Intl.DateTimeFormat(loc, opts).format(ts);
const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
const USD: Intl.NumberFormatOptions = { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" };

export type DayBucket = { kind: "today" | "yesterday" | "week" } | { kind: "day"; day: number };

export function dayBucket(ts: number, now = Date.now()): DayBucket {
  const [day, today] = [startOfDay(ts), startOfDay(now)];
  if (day >= today) {
    return { kind: "today" };
  }
  const d = new Date(today);
  d.setDate(d.getDate() - 1);
  if (day === d.getTime()) {
    return { kind: "yesterday" };
  }
  const w = new Date(today);
  w.setDate(w.getDate() - ((w.getDay() + 6) % 7));
  return day >= w.getTime() ? { kind: "week" } : { kind: "day", day };
}

export const bucketKey = (b: DayBucket): string => (b.kind === "day" ? `day-${b.day}` : b.kind);

export function relativeDay(offset: 0 | -1, loc: string): string {
  const text = new Intl.RelativeTimeFormat(loc, { numeric: "auto" }).format(offset, "day");
  return text.charAt(0).toLocaleUpperCase(loc) + text.slice(1);
}

export const formatNumber = (v: number, loc: string) => nf(loc, { maximumFractionDigits: 0 }, v);
export const formatOptional = (v: number | undefined, text: (v: number) => string, dash: string) =>
  v === undefined ? dash : text(v);
export const formatByteCount = (bytes: number, loc: string) => `${formatNumber(bytes, loc)} B`;
export const formatPercent = (r: number, loc: string) => nf(loc, { style: "percent", maximumFractionDigits: 0 }, r);
export const formatPoints = (r: number, loc: string) => nf(loc, { maximumSignificantDigits: 3 }, r * 100);

export function formatTokens(v: number): string {
  const [sign, abs] = [v < 0 ? "-" : "", Math.abs(v)];
  return abs >= 999_950
    ? `${sign}${(abs / 1e6).toFixed(2).replace(/\.?0+$/, "")}M`
    : abs >= 999.5
      ? `${sign}${(abs / 1e3).toFixed(1).replace(/\.0$/, "")}k`
      : `${sign}${Math.round(abs)}`;
}

/** @internal */
export const formatDate = (ts: number, loc: string, now = Date.now()) =>
  dtf(
    loc,
    sameYear(ts, now) ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" },
    ts
  );

export const formatDayHeading = (ts: number, loc: string, now = Date.now()) =>
  dtf(loc, { ...(sameYear(ts, now) ? { weekday: "short" } : { year: "numeric" }), month: "short", day: "numeric" }, ts);

export function formatActive(ts: number, loc: string, now = Date.now()): string {
  const { kind } = dayBucket(ts, now);
  return kind === "today" || kind === "yesterday"
    ? dtf(loc, CLOCK, ts)
    : kind === "week"
      ? dtf(loc, { weekday: "short" }, ts)
      : formatDate(ts, loc, now);
}

export function formatWhen(ts: number, loc: string, now = Date.now()): string {
  const { kind } = dayBucket(ts, now);
  const day =
    kind === "today" || kind === "yesterday"
      ? new Intl.RelativeTimeFormat(loc, { numeric: "auto" }).format(kind === "today" ? 0 : -1, "day")
      : formatDate(ts, loc, now);
  return `${day} ${dtf(loc, CLOCK, ts)}`;
}

export const formatInterval = (ms: number, loc: string) =>
  nf(
    loc,
    { style: "unit", unit: ms < 1000 ? "millisecond" : "second", maximumSignificantDigits: 3 },
    ms < 1000 ? ms : ms / 1000
  );

export function formatDuration(ms: number, loc: string): string {
  if (ms !== 0 && Math.abs(ms) < 1000) {
    return (ms < 0 ? "-" : "") + formatInterval(Math.abs(ms), loc);
  }
  const total = Math.round(Math.abs(ms) / 1000);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const zh = loc.toLowerCase().startsWith("zh");
  const n = (v: number) => formatNumber(v, loc);
  const parts = [
    h > 0 ? (zh ? `${n(h)}小时` : `${n(h)}h`) : "",
    m > 0 || (h > 0 && !zh) ? (zh ? `${n(m)}分` : `${h > 0 ? String(m).padStart(2, "0") : n(m)}m`) : "",
    h === 0 && m === 0 ? (zh ? `${n(s)}秒` : `${n(s)}s`) : ""
  ].filter(Boolean);
  return (ms < 0 ? "-" : "") + parts.join(zh ? "" : " ");
}

export const formatTokensPerSecond = (v: number, loc: string) =>
  `${nf(loc, Math.abs(v) < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 1 }, v)} tok/s`;

export const formatStart = (ts: number, loc: string, now = Date.now()) =>
  dtf(
    loc,
    { weekday: "short", month: "short", day: "numeric", ...(sameYear(ts, now) ? {} : { year: "numeric" }), ...CLOCK },
    ts
  );

export function formatBytes(bytes: number, loc: string): string {
  if (bytes < 1000) {
    return formatByteCount(bytes, loc);
  }
  const [unit, div] =
    bytes >= 1e9
      ? (["gigabyte", 1e9] as const)
      : bytes >= 1e6
        ? (["megabyte", 1e6] as const)
        : (["kilobyte", 1e3] as const);
  return nf(loc, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1 }, bytes / div);
}

export function elapsedFrom(ts: number | undefined, start: number): string {
  if (ts === undefined || ts <= 0 || start <= 0 || ts < start) {
    return "";
  }
  const total = Math.floor((ts - start) / 1000);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), String(total % 60).padStart(2, "0")];
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export const formatInOut = (i: number | undefined, o: number | undefined, dash: string) =>
  i === undefined && o === undefined
    ? dash
    : `${formatOptional(i, formatTokens, dash)} / ${formatOptional(o, formatTokens, dash)}`;

export function formatUsd(v: number, loc: string): string {
  if (v === 0) {
    return nf(loc, { ...USD, minimumFractionDigits: 2 }, 0);
  }
  if (Math.abs(v) < 0.0001) {
    return `<${nf(loc, { ...USD, maximumFractionDigits: 4 }, 0.0001)}`;
  }
  const opts =
    Math.abs(v) < 0.01 ? { maximumSignificantDigits: 2 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return nf(loc, { ...USD, ...opts }, v);
}

export function formatFailureRate(r: number, loc: string): string {
  const fmt = new Intl.NumberFormat(loc, { style: "percent", maximumSignificantDigits: 3 });
  return r > 0.999 && r < 1 ? `>${fmt.format(0.999)}` : fmt.format(r);
}
