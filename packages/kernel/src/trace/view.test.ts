import { describe, expect, it } from "vite-plus/test";
import { reconstruct } from "../context/reconstruct.ts";
import type { Trace, TraceEvent, TraceEventPayloads } from "../schema/index.ts";
import { capStrings, fitView, toView } from "./view.ts";

const SRC = { file: "f", offset: 0, length: 1, line: 1 };
const T = { schema: "estela" as const, agent: "a", session: { id: "s" }, capabilities: [], agents: [], skipped: [] };
const mk = (events: TraceEvent[], over?: Partial<Trace>): Trace => ({
  ...T,
  events: events.map((e, seq) => ({ ...e, seq, ts: Number.isNaN(e.ts) ? e.ts : seq })),
  ...over
});
const ev = <K extends "user" | "request" | "system">(
  id: string,
  kind: K,
  payload: TraceEventPayloads[K],
  agentId?: string
) => ({
  id,
  seq: 0,
  ts: 0,
  kind,
  payload,
  source: SRC,
  ...(agentId ? { agentId } : {})
});

describe("toView, fitView, and capStrings", () => {
  it("drops originals, caps strings, interns files, merges skipped, and handles keys/surrogates/floor/budgets", () => {
    const long = "y".repeat(5000);
    const pay = {
      text: "x".repeat(300),
      $truncated: [["stale"]],
      output: { stdout: long, lines: ["ok", long], exact: "z".repeat(4096) }
    };
    const s1 = { file: "/logs/a.jsonl", offset: 5, length: 2, line: 3 };
    const skipped = [
      { file: "a", line: 2, reason: "mode" },
      { file: "a", line: 5, reason: "r".repeat(300) },
      { file: "a", line: 9, reason: "mode" },
      { file: "b", line: 1, reason: "mode" }
    ];
    const t = mk(
      [
        { ...ev("e", "user", pay), original: { s: 1 } },
        { ...ev("f", "user", { text: "ok" }), source: s1 },
        ev("g", "user", { text: "b" })
      ],
      {
        session: { id: "s", systemPrompt: "p".repeat(300), tools: [{ description: "d".repeat(300) }] },
        agents: [{ id: "sub", parentId: "main", title: "t".repeat(300) }],
        skipped
      }
    );
    const before = structuredClone(t);
    const vDef = toView(t);
    expect(vDef.events[0]!.payload.output).toEqual({
      stdout: "y".repeat(4096),
      lines: ["ok", "y".repeat(4096)],
      exact: "z".repeat(4096)
    });
    expect(vDef.events[0]!.payload.$truncated).toEqual([
      ["output", "stdout"],
      ["output", "lines", 1]
    ]);

    const v = toView(t, { maxString: 256 });
    expect([t, "original" in v.events[0]!, v.view]).toEqual([before, false, { fitted: false, maxString: 256 }]);
    expect([v.events[0]!.payload.text, v.session.systemPrompt, v.agents[0]!.title]).toEqual([
      "x".repeat(256),
      "p".repeat(256),
      "t".repeat(256)
    ]);
    expect(v.session.$truncated).toEqual([["systemPrompt"], ["tools", 0, "description"]]);
    expect([v.sourceFiles, v.events.map((e) => e.source.file)]).toEqual([
      ["f", "/logs/a.jsonl"],
      ["0", "1", "0"]
    ]);
    expect(v.skipped).toEqual([
      { file: "a", line: 2, reason: "mode", count: 2 },
      { file: "a", line: 5, reason: "r".repeat(256), count: 1 },
      { file: "b", line: 1, reason: "mode", count: 1 }
    ]);

    const [emoji, k, a] = ["\u{1F600}", "k".repeat(256), "a".repeat(256)];
    const fits = `${"a".repeat(254)}${emoji}`;
    const edge = {
      "a.b": "x".repeat(300),
      [`${k}k`]: 1,
      face: `${"a".repeat(255)}${emoji}`,
      ok: fits,
      [`${a}1`]: 1,
      [`${a}2`]: 2,
      [a]: 0
    };
    const got = toView(mk([ev("e", "user", edge)]), { maxString: 0 }).events[0]!.payload;
    expect([got["a.b"], got[k], got.face, got.ok, got[`${a}#2`], got[`${a}#3`], got[a]]).toEqual([
      "x".repeat(256),
      1,
      "a".repeat(255),
      fits,
      1,
      2,
      0
    ]);
    expect(got.$truncated).toEqual([["a.b"], [k], ["face"], [`${a}#2`], [`${a}#3`]]);

    const broken = mk([{ ...ev("e", "user", {}), ts: Number.NaN }]);
    expect(() => toView(broken)).toThrow(new TypeError("toView: events.0.ts: Invalid input"));
    expect(() => fitView(broken)).toThrow(new TypeError("fitView: events.0.ts: Invalid input"));

    expect(capStrings({ text: "abcdef", list: ["xy", "longer"], abcdefgh: 1, n: 5 }, 4)).toEqual({
      value: { text: "abcd", list: ["xy", "long"], abcd: 1, n: 5 },
      truncated: [["text"], ["list", 1], ["abcd"]]
    });
    const proto = capStrings(JSON.parse('{"__proto__": "plain text", "other": "kept"}'), 4096);
    expect([JSON.stringify(proto.value), proto.truncated]).toEqual(['{"__proto__":"plain text","other":"kept"}', []]);

    const byteLen = (tr: Trace) => new TextEncoder().encode(JSON.stringify(tr)).byteLength;
    const big = () => mk(Array.from({ length: 100 }, (_, i) => ev(`e${i}`, "user", { text: "x".repeat(10_000) })));
    for (const [maxBytes, maxString, withinBudget] of [
      [1e7, 4096, true],
      [2e5, 1728, true],
      [1000, 256, false]
    ] as const) {
      const res = fitView(big(), { maxBytes });
      expect(res.trace.view).toEqual({ fitted: true, maxString, budgetBytes: maxBytes, withinBudget });
      expect([res.bytes, (res.trace.events[0]!.payload.text as string).length]).toEqual([
        byteLen(res.trace),
        maxString
      ]);
    }
  });

  it("deduplicates prompt snapshots across lanes, keeps reconstruct parity, and treats empty tools as empty", () => {
    const toolsA = [{ name: "Read", schema: { input_schema: { type: "object" } } }];
    const toolsB = [...toolsA, { name: "Grep" }];
    const snap = (id: string, p: Omit<TraceEventPayloads["system"], "type">, agentId?: string) =>
      ev(id, "system", { type: "prompt_snapshot", ...p }, agentId);
    const evs: TraceEvent[] = [
      snap("p1", { systemPrompt: "one" }),
      snap("p2", { systemPrompt: "one", tools: toolsA, cliPrefix: "x" }),
      snap("s1", { systemPrompt: "one" }, "sub"),
      ev("rs", "request", {}, "sub"),
      snap("p3", { systemPrompt: "one", tools: toolsA }),
      ev("r2", "request", {}),
      snap("p4", { systemPrompt: "two", tools: toolsB }),
      snap("p5", { systemPrompt: "two", tools: [] }),
      ev("r3", "request", {})
    ];
    const full = mk(evs, {
      session: { id: "s", systemPrompt: "two", tools: toolsB },
      capabilities: ["systemPrompt", "toolSchemas"],
      agents: [{ id: "main" }, { id: "sub", parentId: "main", systemPrompt: "one" }]
    });
    const view = toView(full);
    const ps = (x: object) => ({ type: "prompt_snapshot", ...x });
    const got = Object.fromEntries(view.events.filter((e) => e.kind === "system").map((e) => [e.id, e.payload]));
    expect(got).toEqual({
      p1: ps({ systemPrompt: "one" }),
      p2: ps({ systemPromptSameAs: "p1", tools: toolsA, cliPrefix: "x", $truncated: [["systemPrompt"]] }),
      s1: ps({ systemPromptSameAs: "p1", $truncated: [["systemPrompt"]] }),
      p3: ps({ systemPromptSameAs: "p1", toolsSameAs: "p2", $truncated: [["systemPrompt"], ["tools"]] }),
      p4: ps({ systemPrompt: "two", tools: toolsB }),
      p5: ps({ systemPromptSameAs: "p4", tools: [], $truncated: [["systemPrompt"]] })
    });
    for (const item of full.events) {
      expect(reconstruct(view, item.id), item.id).toEqual(reconstruct(full, item.id));
    }
    const toolSlot = (t: Trace, id: string) => {
      const r = reconstruct(t, id);
      return r.completeness === "unavailable" ? undefined : r.slots.find((s) => s.name === "tools");
    };
    expect(toolSlot(full, "r2")).toMatchObject({ status: "present", recordedBy: "p3" });
    expect(toolSlot(full, "r3")).toMatchObject({ status: "empty", recordedBy: "p5" });
    expect(toolSlot({ ...full, events: [ev("r", "request", {})], session: { id: "s", tools: [] } }, "r")?.status).toBe(
      "empty"
    );
  });
});
