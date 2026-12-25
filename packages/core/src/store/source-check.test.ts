import type { Trace, TraceEvent } from "@rivus/estela-kernel";
import { describe, expect, it } from "vite-plus/test";
import { checkedOriginal, fingerprint, fingerprints } from "./source-check.ts";

const fs = {
  stat: async () => ({ kind: "file" as const, size: 0, mtimeMs: 1 }),
  read: () => {
    throw new Error("raw read should not run");
  }
};
const orig = { type: "text", text: "from a row" };
const sqlite = { table: "part", column: "data", rowid: 1 };
const sqlEv: TraceEvent = {
  id: "part:1",
  seq: 0,
  ts: 1,
  kind: "user",
  payload: { text: "from a row" },
  source: { file: "/data/opencode.db", offset: 0, length: 0, line: 1, sqlite }
};
const zstdEv = (offset = 0, length = 120, line = 4): TraceEvent => ({
  ...sqlEv,
  source: { file: "/data/session.jsonl.zst", offset, length, line, codec: "zstd" }
});
const unavail = (m: string) => ({ status: "unavailable", reason: expect.stringContaining(m) });

describe("checkedOriginal", () => {
  it("handles missing resolvers, compressed offsets/growth/races, and SQLite reads/failures/mutations", async () => {
    for (const target of [sqlEv, zstdEv(50, 10, 1)]) {
      expect(await checkedOriginal(fs, undefined, target, undefined, 0)).toEqual(unavail("needs a platform reader"));
    }
    const fp = fingerprint(orig, true);
    for (const stamp of [undefined, { size: 0, mtimeMs: 1 }]) {
      let calls = 0;
      const res = await checkedOriginal(
        fs,
        async (s) => {
          calls += 1;
          expect(s.codec).toBe("zstd");
          return orig;
        },
        zstdEv(1000, 200, 2),
        stamp,
        fp
      );
      expect(res).toEqual({ status: "available", original: orig });
      expect(calls).toBe(1);
    }

    const msg = (text: string) => ({ type: "message", message: { role: "user", content: [{ type: "text", text }] } });
    const [nested, target] = [msg("hello"), zstdEv()];
    const [expected] = fingerprints({ events: [{ ...target, original: nested }] } as unknown as Trace);
    const grownFs = { ...fs, stat: async () => ({ kind: "file" as const, size: 900, mtimeMs: 2 }) };
    const grown = await checkedOriginal(grownFs, async () => nested, target, { size: 600, mtimeMs: 1 }, expected!);
    expect(grown).toEqual({ status: "available", original: nested });

    let stats = 0;
    const racingFs = {
      ...fs,
      stat: async () => ({ kind: "file" as const, size: 600, mtimeMs: ++stats === 1 ? 1 : 2 })
    };
    const raced = await checkedOriginal(racingFs, async () => msg("world"), target, { size: 600, mtimeMs: 1 }, fp);
    expect(raced).toEqual(unavail("holds a different record"));
    expect(stats).toBe(2);

    const sqlRead = async (s: TraceEvent["source"]) => {
      expect(s.sqlite).toEqual(sqlite);
      return orig;
    };
    expect(await checkedOriginal(fs, sqlRead, sqlEv, undefined, fp)).toEqual({ status: "available", original: orig });

    const errRead = async () => {
      throw new Error("row is gone");
    };
    expect(await checkedOriginal(fs, errRead, sqlEv, undefined, fp)).toEqual(unavail("row is gone"));

    const loaded = { type: "text", content: { text: "a".repeat(300) } };
    const mutated = async () => ({ ...loaded, content: { text: "b".repeat(300) } });
    const bad = await checkedOriginal(fs, mutated, sqlEv, { size: 0, mtimeMs: 1 }, fingerprint(loaded, true));
    expect(bad).toEqual(unavail("holds a different record"));
  });
});
