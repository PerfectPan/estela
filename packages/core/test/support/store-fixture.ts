import { compact, type Trace, type TraceEvent } from "@rivus/estela-kernel";
import type { FileStamp, LoadedTrace, LoadHandle, TraceStoreDeps } from "../../src/store/trace-store.ts";
import { cloneDeepWith } from "es-toolkit/object";
import * as z from "zod/mini";
import { TraceStore } from "../../src/store/trace-store.ts";

const enc = new TextEncoder();
export const HOME = ["", "home", "u"].join("/");

export const redact = {
  value: <T>(v: T): T => cloneDeepWith(v, (x) => (typeof x === "string" ? x.replaceAll(HOME, "~") : undefined)),
  text: (t: string): string => t.replaceAll(HOME, "~")
};

const recSchema = z.looseObject({ id: z.string(), kind: z.enum(["user", "request"]), text: z.optional(z.string()) });
export const recordOf = (orig: unknown) => z.parse(recSchema, orig);
export const evOf = (id: string, seq: number, text?: string, file = "f"): TraceEvent => ({
  id,
  seq,
  ts: seq * 1000,
  kind: "user",
  payload: text === undefined ? {} : { text },
  source: { file, offset: seq * 100, length: 50, line: seq + 1 }
});
export const traceOf = (events: TraceEvent[], extra: Partial<Trace> = {}): Trace => ({
  schema: "estela",
  agent: "test",
  session: { id: "s1" },
  capabilities: [],
  agents: [{ id: "main" }],
  events,
  skipped: [],
  ...extra
});
export const u = (id: string, text?: string, extra?: Record<string, unknown>) => ({
  ...compact({ id, kind: "user" as const, text }),
  ...extra
});
export const deferred = () => Promise.withResolvers<void>();
export const zstdOf = (trace: Trace): Trace => ({
  ...trace,
  events: trace.events.map((e) => ({ ...e, source: { ...e.source, codec: "zstd" as const } }))
});

export async function openUncached(store: TraceStore, id: string, owner?: object) {
  const h = await store.open(id, owner);
  if (h.cached) {
    throw new Error(`expected uncached open of ${id}`);
  }
  return h as Extract<LoadHandle, { cached: false }>;
}

export function fixture() {
  const files = new Map<string, Uint8Array>();
  const mtimes = new Map<string, number>();
  const reads: { file: string; start: number; end: number }[] = [];
  let clock = 1;
  const put = (file: string, text: string) => {
    files.set(file, enc.encode(text));
    mtimes.set(file, clock++);
  };
  const write = (file: string, recs: unknown[]) => put(file, `${recs.map((r) => JSON.stringify(r)).join("\n")}\n`);
  const log = (id: string, recs: unknown[]) => write(`/logs/${id}.jsonl`, recs);
  const parse = (file: string): Trace => {
    const events: TraceEvent[] = [];
    let [offset, line] = [0, 1];
    for (const text of new TextDecoder().decode(files.get(file)!).split("\n")) {
      const length = enc.encode(text).byteLength;
      if (text) {
        const original: unknown = JSON.parse(text);
        const r = z.parse(recSchema, original);
        const payload = r.text === undefined ? {} : { text: r.text };
        const at = {
          id: r.id,
          seq: events.length,
          ts: events.length,
          source: { file, offset, length, line },
          original
        };
        events.push(r.kind === "user" ? { ...at, kind: "user", payload } : { ...at, kind: "request", payload });
      }
      offset += length + 1;
      line += 1;
    }
    return traceOf(events, { session: { id: file }, capabilities: ["requests"] });
  };
  const fs: TraceStoreDeps["fs"] = {
    async *read(file, range) {
      const bytes = files.get(file);
      if (!bytes) {
        throw new Error(`missing ${file}`);
      }
      if (range) {
        reads.push({ file, start: range.start, end: range.end ?? bytes.byteLength });
        yield bytes.slice(range.start, range.end ?? bytes.byteLength);
        return;
      }
      yield bytes;
    },
    async stat(file) {
      const bytes = files.get(file);
      return bytes ? { kind: "file", size: bytes.byteLength, mtimeMs: mtimes.get(file) ?? 0 } : undefined;
    }
  };
  const stamp = async (file: string): Promise<FileStamp> => {
    const { size, mtimeMs } = (await fs.stat(file))!;
    return { size, mtimeMs };
  };
  const store = (overrides: Partial<TraceStoreDeps> & { parse?: (file: string) => Trace } = {}) => {
    const [loads, signals, gates] = [
      [] as string[],
      new Map<string, AbortSignal>(),
      new Map<string, ReturnType<typeof deferred>>()
    ];
    const { parse: custom = parse, ...deps } = overrides;
    const load: TraceStoreDeps["load"] = async (session, opts): Promise<LoadedTrace> => {
      loads.push(session.key);
      signals.set(session.key, opts.signal);
      opts.onProgress(10);
      const gate = gates.get(session.key);
      if (gate) {
        await Promise.race([
          gate.promise,
          new Promise((_, rej) => opts.signal.addEventListener("abort", () => rej(opts.signal.reason)))
        ]);
      }
      opts.onProgress(1e9);
      return { trace: custom(session.target.path), canonical: false };
    };
    const resolve: TraceStoreDeps["resolve"] = (id) =>
      id.startsWith("missing") ? undefined : { key: id, target: { path: `/logs/${id}.jsonl` } };
    return { store: new TraceStore({ fs, resolve, load, ...deps }), loads, signals, gates };
  };
  return { files, reads, write, log, put, parse, fs, stamp, store };
}
