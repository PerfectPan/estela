import { omitBy } from "es-toolkit/object";
import type { ContextSlot, TraceEvent } from "./schema/types.ts";

type Defined<T extends object> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};

// omitBy drops only `undefined` values while TS types its return as `Partial<T>`.
export function compact<T extends object>(obj: T): Defined<T>;
export function compact<T extends object>(obj: T): Partial<T> {
  return omitBy(obj, (value) => value === undefined);
}

export function cutUtf16(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  const high = value.charCodeAt(max - 1);
  return value.slice(0, high >= 0xd800 && high <= 0xdbff ? max - 1 : max);
}

let utf8: InstanceType<typeof TextEncoder> | undefined;
export const utf8Bytes = (text: string): number => (utf8 ??= new TextEncoder()).encode(text).byteLength;
export const jsonBytes = (value: unknown): number => utf8Bytes(JSON.stringify(value));
export const FNV_OFFSET = 0x811c9dc5;

export function fnv1a(text: string, seed = FNV_OFFSET): number {
  let hash = seed | 0;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

export function sumDefined(values: Iterable<number | undefined>): number | undefined {
  let [total, any] = [0, false];
  for (const v of values) {
    if (v !== undefined) {
      [total, any] = [total + v, true];
    }
  }
  return any ? total : undefined;
}

export function durationSum(events: readonly TraceEvent[]): number | undefined {
  const [turns, requests]: [(number | undefined)[], (number | undefined)[]] = [[], []];
  for (const e of events) {
    if (e.kind === "system" && e.payload.type === "turn_duration") {
      turns.push(e.payload.durationMs);
    } else if (e.kind === "request") {
      requests.push(e.payload.durationMs);
    }
  }
  return sumDefined(turns) ?? sumDefined(requests);
}

export const isRecordedTs = (ts: number | undefined): ts is number =>
  ts !== undefined && ts > 0 && Number.isFinite(ts) && Number.isFinite(new Date(ts).getTime());

export function recordedTsBounds(events: readonly TraceEvent[]): { start: number; end: number } {
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const e of events) {
    if (isRecordedTs(e.ts)) {
      start = Math.min(start, e.ts);
      end = Math.max(end, e.ts);
    }
  }
  return Number.isFinite(start) ? { start, end } : { start: 0, end: 0 };
}

export const slotEventIds = (slot: ContextSlot): readonly string[] =>
  slot.status === "present" && "eventIds" in slot ? slot.eventIds : [];
