import type { TraceIds } from "@rivus/estela-core";
import { compact, cutUtf16, isRecordedTs } from "@rivus/estela-kernel";

export const RESULT_CHARS = 40_000;
export const TITLE_CHARS = 200;
export const PROMPT_CHARS = 300;
export const PATH_CHARS = 300;
export const FIELD_CHARS = 128;
export const ITEM_IDS = 20;
export const SURFACE_IDS = 100;
export const SUMMARY_LANES = 50;
export const SUMMARY_NUMBERS = [
  "turns",
  "requests",
  "inputTokens",
  "outputTokens",
  "durationMs",
  "compactions",
  "subagents",
  "failedTools"
] as const;
export type CutPath = (string | number)[];
export type Redaction = { value: <T>(value: T) => T; text: (text: string) => string };

export const failType = (message: string): never => {
  throw new TypeError(message);
};
/** Redact before cutting so a cut never leaves part of a home path or token unredacted. */
/** @internal */
export function shown(text: string, max: number, redaction: Redaction): { text: string; cut: boolean } {
  const scrubbed = redaction.text(text);
  const cut = cutUtf16(scrubbed, max);
  return { text: cut, cut: cut.length < scrubbed.length };
}
export const iso = (ms: number): string => new Date(ms).toISOString();
export const optIso = (ms: number | undefined): string | undefined =>
  isRecordedTs(ms) ? new Date(ms).toISOString() : undefined;
export const jsonChars = (value: unknown): number => JSON.stringify(value).length;
export function clip(
  v: string | undefined,
  max: number,
  path: CutPath,
  cut: CutPath[],
  r: Redaction
): string | undefined {
  if (v === undefined) {
    return undefined;
  }
  const res = shown(v, max, r);
  if (res.cut) {
    cut.push(path);
  }
  return res.text;
}
const take = <T>(list: readonly T[], keep: number, path: CutPath, cut: CutPath[], tail = false): T[] => {
  if (list.length > keep) {
    cut.push(path);
  }
  return keep === 0 ? [] : tail ? list.slice(Math.max(0, list.length - keep)) : list.slice(0, keep);
};
export const firstIds = (list: readonly string[], path: CutPath, ids: TraceIds, cut: CutPath[]): string[] =>
  ids.events(take(list, ITEM_IDS, path, cut));
export const lastIds = (
  list: readonly string[],
  keep: number,
  path: CutPath,
  ids: TraceIds,
  cut: CutPath[]
): string[] => ids.events(take(list, keep, path, cut, true));
export const clipList = (
  list: readonly string[],
  max: number,
  path: CutPath,
  cut: CutPath[],
  r: Redaction,
  tail = false
): string[] => take(list, max, path, cut, tail).map((item, i) => clip(item, FIELD_CHARS, [...path, i], cut, r)!);
export const withCut = <T extends object>(obj: T, cut: CutPath[]) =>
  compact({ ...obj, truncated: cut.length > 0 ? cut : undefined });
export function shrinkToFit<T>(start: number, min: number, build: (keep: number) => T, budget = RESULT_CHARS): T {
  let [keep, result] = [start, build(start)];
  while (jsonChars(result) > budget && keep > min) {
    result = build((keep = Math.floor(keep / 2)));
  }
  return result;
}
/** @internal */
export function pageWithin<S, T>(
  all: readonly S[],
  win: { offset: number; limit: number },
  render: (item: S, index: number) => T,
  base: number,
  budget = RESULT_CHARS
): { items: T[]; nextOffset: number | undefined } {
  const items: T[] = [];
  let used = base + 2;
  const end = Math.min(all.length, win.offset + win.limit);
  for (let i = win.offset; i < end; i++) {
    const item = render(all[i]!, i);
    const size = jsonChars(item) + (items.length > 0 ? 1 : 0);
    if (items.length > 0 && used + size > budget) {
      return { items, nextOffset: i };
    }
    items.push(item);
    used += size;
  }
  return { items, nextOffset: end < all.length ? end : undefined };
}
// Computed property `[key]` widens to `{ [x: string]: V }` in TS object literals.
function singleton<K extends string, V>(key: K, value: V): Record<K, V>;
function singleton(key: string, value: unknown): object {
  return { [key]: value };
}

export function paginate<B extends object, K extends string, S, T>(
  base: B,
  key: K,
  all: readonly S[],
  win: { offset?: number; limit?: number },
  defaultLimit: number,
  render: (item: S, index: number) => T,
  budget = RESULT_CHARS
): B & { offset: number } & Record<K, T[]> & { nextOffset?: number } {
  const [offset, limit] = [win.offset ?? 0, win.limit ?? defaultLimit];
  const head = { ...base, offset };
  const page = pageWithin(
    all,
    { offset, limit },
    render,
    jsonChars({ ...head, [key]: [], nextOffset: all.length }),
    budget
  );
  const field = singleton(key, page.items);
  return page.nextOffset === undefined ? { ...head, ...field } : { ...head, ...field, nextOffset: page.nextOffset };
}
