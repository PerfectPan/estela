import type { HomeRedaction } from "@rivus/estela-server";
import { isLazyJsonArray } from "@rivus/estela-kernel";
import { isPlainObject } from "es-toolkit/predicate";

export interface JsonTarget {
  writeFile(text: string, encoding: "utf8"): Promise<void>;
}

/** Non-plain wrapper so per-object redaction passes nested containers through alongside their redacted keys. */
class Held {
  readonly value: unknown;
  constructor(value: unknown) {
    this.value = value;
  }
}

const isContainer = (v: unknown): boolean => Array.isArray(v) || isLazyJsonArray(v) || isPlainObject(v);
const indent = (depth: number): string => "  ".repeat(depth);
// Why: JSON.stringify returns `undefined` for `undefined`, functions, and symbols despite TS typing it as `string`.
const stringify = (v: unknown): string | undefined => JSON.stringify(v);

/** Streams 2-space JSON in chunks, redacting each object and array leaf identically to whole-tree redaction. */
export async function writeJson(
  target: JsonTarget,
  root: unknown,
  { redaction, chunkChars = 1024 * 1024 }: { redaction: HomeRedaction | undefined; chunkChars?: number }
): Promise<void> {
  let pending: string[] = [];
  let pendingChars = 0;

  async function flush(): Promise<void> {
    if (pending.length === 0) {
      return;
    }
    const text = pending.join("");
    pending = [];
    pendingChars = 0;
    await target.writeFile(text, "utf8");
  }

  async function piece(text: string): Promise<void> {
    if (text.length >= chunkChars) {
      await flush();
      await target.writeFile(text, "utf8");
      return;
    }
    pending.push(text);
    pendingChars += text.length;
    if (pendingChars >= chunkChars) {
      await flush();
    }
  }

  async function writeVal(v: unknown, depth: number): Promise<void> {
    if (Array.isArray(v) || isLazyJsonArray(v)) {
      const items = Array.isArray(v) ? v : v.items();
      let empty = true;
      await piece("[");
      for (const item of items) {
        await piece(`${empty ? "\n" : ",\n"}${indent(depth + 1)}`);
        empty = false;
        await writeVal(item, depth + 1);
      }
      await piece(empty ? "]" : `\n${indent(depth)}]`);
      return;
    }
    if (isPlainObject(v)) {
      const entries = Object.entries(v);
      const source = redaction
        ? Object.entries(
            redaction.value(Object.fromEntries(entries.map(([k, f]) => [k, isContainer(f) ? new Held(f) : f])))
          )
        : entries;
      let first = true;
      await piece("{");
      for (const [key, raw] of source) {
        const field = raw instanceof Held ? raw.value : raw;
        const container = isContainer(field);
        const text = container ? undefined : stringify(field);
        if (!container && text === undefined) {
          continue;
        }
        await piece(`${first ? "\n" : ",\n"}${indent(depth + 1)}${JSON.stringify(key)}: `);
        first = false;
        await (container ? writeVal(field, depth + 1) : piece(text!));
      }
      await piece(first ? "}" : `\n${indent(depth)}}`);
      return;
    }
    await piece(stringify(typeof v === "string" && redaction ? redaction.text(v) : v) ?? "null");
  }

  await writeVal(root, 0);
  await flush();
}
