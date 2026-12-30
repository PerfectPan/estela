import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TranscriptEventKind } from "@rivus/agent-kit/transcript";
import { describe, expect, it } from "vite-plus/test";
import type { ContextSlot, ReconstructResult, Trace, TraceEvent, TraceEventPayloads } from "../schema/index.ts";
import { assertTrace, isTrace } from "../schema/index.ts";
import { toView } from "../trace/view.ts";
import { slotEventIds } from "../utils.ts";
import { diffContext, type ContextDiff, type ContextDiffResult } from "./diff.ts";
import { reconstruct } from "./reconstruct.ts";

type Body = { [K in TranscriptEventKind]: { kind: K; payload: TraceEventPayloads[K] } }[TranscriptEventKind];
type Ex = { agentId?: string; shadowedBy?: string };
const SRC = { file: "f", offset: 0, length: 1, line: 1 };
const CAPS: Trace["capabilities"] = ["requests", "usage", "compaction", "subagents"];
const T = {
  schema: "estela" as const,
  agent: "a",
  session: { id: "s" },
  capabilities: [] as Trace["capabilities"],
  agents: [],
  skipped: []
};
const fixture = join(dirname(fileURLToPath(import.meta.url)), "../../test/fixtures/compaction.trace.json");

const okRec = (r: ReconstructResult) => {
  if (r.completeness === "unavailable") {
    throw new Error("unavailable");
  }
  return r;
};
const okDiff = (d: ContextDiff): ContextDiffResult => {
  if (d.status !== "compared") {
    throw new Error(`rejected: ${d.reason}`);
  }
  return d;
};
const slot = (r: ReconstructResult, n: ContextSlot["name"]) => okRec(r).slots.find((s) => s.name === n)!;
// One object per line: every own entry as `key=value` in key order, so a wide expectation stays one line.
const oneLine = (o: object) =>
  Object.entries(o)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(" ");
const meta = (t: Trace, ids: string[]) =>
  ids.map((id) =>
    okRec(reconstruct(t, id))
      .slots.slice(0, 2)
      .map((s) => ("recordedBy" in s && s.recordedBy ? `${s.status}:${s.recordedBy}` : s.status))
      .join("/")
  );
const ev = (id: string, body: Body, ex?: Ex): TraceEvent => ({ id, seq: 0, ts: 0, source: SRC, ...ex, ...body });
const u = (id: string, text: string, ex?: Ex) => ev(id, { kind: "user", payload: { text } }, ex);
const req = (id: string, n?: number, ex?: Ex) =>
  ev(id, { kind: "request", payload: n === undefined ? {} : { usage: { inputTokens: n } } }, ex);
const snap = (id: string, p: TraceEventPayloads["system"], ex?: Ex) =>
  ev(id, { kind: "system", payload: { type: "prompt_snapshot", ...p } }, ex);
const mk = (events: TraceEvent[] = [], o?: Partial<Trace>): Trace => ({
  ...T,
  agents: [{ id: "main" }],
  ...o,
  events: events.map((e, seq) => ({ ...e, seq, ts: seq, source: { ...SRC, line: seq + 1 } }))
});

describe("reconstruct", () => {
  it("handles compaction shadowing, slots, recorded tokens, and keeps the archive", async () => {
    const raw: unknown = JSON.parse(await readFile(fixture, "utf8"));
    expect(isTrace(raw)).toBe(true);
    assertTrace(raw, fixture);
    const at = (id: string) => okRec(reconstruct(raw, id));
    const [e3, e4, e6, e7] = [at("e3"), at("e4"), at("e6"), at("e7")];
    expect([e3.completeness, e3.visibleIds.includes("e3")]).toEqual(["partial", true]);
    expect([e4.removedIds, e4.tokens, slot(e4, "summary").status]).toEqual([[], [], "empty"]);
    expect(["e5", "e3", "e4"].map((id) => e6.visibleIds.includes(id))).toEqual([true, false, false]);
    expect([raw.events.some((e) => e.id === "e3"), e7.removedIds, e7.unavailable]).toEqual([
      true,
      ["e3", "e4"],
      ["system", "tools"]
    ]);
    expect(e7.slots).toEqual([
      { name: "system", status: "unavailable" },
      { name: "tools", status: "unavailable" },
      { name: "summary", status: "present", eventIds: ["e5"] },
      { name: "messages", status: "empty" },
      { name: "currentTurn", status: "present", eventIds: ["e2", "e6"] }
    ]);
    expect(e7.tokens).toEqual([
      { slots: ["system", "tools", "summary", "messages", "currentTurn"], tokens: 30, from: "request.inputTokens" },
      { slots: ["system", "tools", "summary", "messages"], tokens: 100, from: "compaction.postTokens" }
    ]);
  });

  it("isolates lanes, gates systemPrompt, handles promptless turns, missing events, and latest snapshots", () => {
    const subEx = { agentId: "sub" };
    const agents = [
      { id: "main" },
      { id: "sub", parentId: "main" },
      { id: "own", parentId: "main", systemPrompt: "sub" }
    ];
    const evs: TraceEvent[] = [
      u("p", "go"),
      ev("k", { kind: "compaction", payload: { postTokens: 5 } }),
      ev("st", { kind: "tool_call", payload: { callId: "c", name: "task" } }, subEx),
      ev("sa", { kind: "assistant", payload: {} }, subEx),
      req("sr", undefined, subEx),
      req("or", undefined, { agentId: "own" }),
      req("mr")
    ];
    const t = mk(evs, {
      session: { id: "s", systemPrompt: "main" },
      capabilities: ["requests", "systemPrompt"],
      agents
    });
    const sub = okRec(reconstruct(t, "sr"));
    expect([
      sub.visibleIds,
      sub.tokens,
      slotEventIds(slot(sub, "currentTurn")),
      slotEventIds(slot(sub, "messages"))
    ]).toEqual([["st", "sa", "sr"], [], ["st", "sa"], []]);
    expect([
      slot(sub, "system").status,
      slot(sub, "summary").status,
      slot(reconstruct(t, "or"), "system").status
    ]).toEqual(["unavailable", "unavailable", "present"]);
    const main = okRec(reconstruct(t, "mr"));
    expect([main.visibleIds, slot(main, "system").status]).toEqual([["p", "k", "mr"], "present"]);
    expect(main.tokens).toEqual([
      { slots: ["system", "tools", "summary", "messages"], tokens: 5, from: "compaction.postTokens" }
    ]);

    const noPrompt = okRec(reconstruct(mk([ev("a", { kind: "assistant", payload: {} }), req("r")]), "r"));
    expect([slotEventIds(slot(noPrompt, "messages")), slot(noPrompt, "currentTurn").status]).toEqual([["a"], "empty"]);
    const sys = mk([ev("s1", { kind: "system", payload: { text: "hint" } })], { agents: [] });
    expect(reconstruct(sys, "s1").unavailable).toContain("system");
    expect(reconstruct({ ...sys, session: { id: "s", systemPrompt: "p" } }, "s1").unavailable).toContain("system");
    expect(reconstruct(mk(), "missing")).toMatchObject({ completeness: "unavailable", unavailable: ["event"] });

    const codex = mk([req("r0"), snap("t1", { tools: [{ name: "a" }] }), req("r1")], {
      agent: "codex",
      session: { id: "s", systemPrompt: "Be precise.", tools: [{ name: "a" }] },
      capabilities: ["systemPrompt", "toolSchemas"]
    });
    expect(meta(codex, ["r0", "r1"])).toEqual(["present/unavailable", "present/present:t1"]);

    const sEvs = [
      req("r0"),
      snap("s1", { systemPrompt: "one" }),
      req("r1"),
      snap("s2", { systemPrompt: "one", tools: [{ name: "a" }] }),
      snap("u1", { systemPrompt: "sub" }, subEx),
      req("ru", undefined, subEx),
      req("rb", undefined, { agentId: "bare" }),
      snap("s3", { systemPrompt: "two", tools: [{ name: "b" }] }),
      req("r2")
    ];
    const st = mk(sEvs, {
      session: { id: "s", systemPrompt: "two", tools: [{ name: "b" }] },
      capabilities: ["systemPrompt", "toolSchemas"],
      agents: [{ id: "main" }, { id: "sub", parentId: "main", systemPrompt: "sub" }, { id: "bare", parentId: "main" }]
    });
    expect(meta(st, ["r0", "r1", "s2", "r2", "ru", "rb"]).join(",")).toBe(
      "unavailable/unavailable,present:s1/unavailable,present:s2/present:s2,present:s3/present:s3,present:u1/unavailable,unavailable/unavailable"
    );
    expect(reconstruct(st, "r1").unavailable).toEqual(["tools", "summary"]);
  });
});

describe("diffContext", () => {
  it("tracks compaction, symmetry, self-diff, unavailable slots, subagents, rejections, and prompt/tool changes", () => {
    const [sh, subEx] = [{ shadowedBy: "k" }, { agentId: "sub" }];
    const a = (id: string, ex?: Ex) => ev(id, { kind: "assistant", payload: { text: id } }, ex);
    const t = mk(
      [
        u("p1", "first", sh),
        req("r1", 100, sh),
        a("a1", sh),
        u("p2", "second", sh),
        u("sp", "task", subEx),
        req("sr1", 10, subEx),
        a("sa1", subEx),
        req("r2", 200, sh),
        a("a2", sh),
        req("sr2", undefined, subEx),
        ev("k", { kind: "compaction", payload: { trigger: "auto", preTokens: 250, postTokens: 40 } }),
        ev("sum", { kind: "user", payload: { text: "summary", compactSummary: true } }),
        u("p3", "third"),
        req("r3", 60),
        a("a3")
      ],
      { capabilities: CAPS, agents: [{ id: "main" }, { id: "sub", parentId: "main" }] }
    );
    const d = okDiff(diffContext(t, "r2", "r3"));
    expect([d.compacted, d.compactionIds, d.left, d.entered]).toEqual([
      t.events.filter((e) => e.shadowedBy === "k").map((e) => e.id),
      ["k"],
      ["p1", "a1", "p2"],
      ["k", "sum", "p3"]
    ]);
    expect(d.inputTokens).toEqual({ status: "both", before: 200, after: 60, delta: -140 });
    const sl = (n: string) => d.slots.find((s) => s.name === n);
    expect(oneLine(sl("summary")!)).toBe(
      "name=summary change=compared before=empty after=present added=k,sum removed= unchanged="
    );
    expect(sl("currentTurn")).toMatchObject({ added: ["p3"], removed: ["p2"], unchanged: [] });
    expect(sl("messages")).toMatchObject({ before: "present", after: "empty", removed: ["p1", "a1"] });
    expect(diffContext(t, "r3", "r2")).toEqual(d);

    const self = okDiff(diffContext(t, "r3", "r3"));
    expect(self).toMatchObject({ entered: [], left: [], compacted: [], compactionIds: [], inputTokens: { delta: 0 } });
    expect(self.slots.every((s) => s.change !== "compared" || (!s.added.length && !s.removed.length))).toBe(true);

    const plain = okDiff(diffContext(t, "r1", "r2"));
    expect([plain.system.change, plain.tools.change]).toEqual(["unavailable", "unavailable"]);
    expect(plain.slots.slice(0, 2).map((s) => `${s.name}:${s.change}:${s.before}:${s.after}`)).toEqual([
      "system:unavailable:unavailable:unavailable",
      "tools:unavailable:unavailable:unavailable"
    ]);

    const sub = okDiff(diffContext(t, "sr1", "sr2"));
    expect(sub).toMatchObject({
      lane: "sub",
      entered: ["sa1"],
      compacted: [],
      compactionIds: [],
      inputTokens: { status: "incomplete", before: 10, after: undefined }
    });
    expect(sub.slots.find((s) => s.name === "summary")).toMatchObject({ before: "empty", after: "empty" });
    expect([diffContext(t, "r2", "sr2"), diffContext(t, "r2", "nope")].map(oneLine)).toEqual([
      "status=rejected reason=different-lanes lanes=main,sub",
      "status=rejected reason=event-not-found missing=nope"
    ]);

    const [read, shell] = [
      { name: "Read", description: "Read a file" },
      { type: "function", function: { name: "shell" } }
    ];
    const pt = mk(
      [
        snap("s1", { systemPrompt: "one", tools: [read] }),
        req("r1", 1),
        snap("s2", { systemPrompt: "one", tools: [read] }),
        req("r2", 2),
        snap("s3", { systemPrompt: "two", tools: [shell] }),
        req("r3", 3),
        snap("s4", { systemPrompt: "two", tools: [{ description: "no name" }] }),
        req("r4", 4)
      ],
      { capabilities: ["systemPrompt", "toolSchemas"] }
    );
    for (const s of [pt, toView(pt)]) {
      expect(okDiff(diffContext(s, "r1", "r2"))).toMatchObject({
        system: { change: "same" },
        tools: { change: "same" }
      });
      expect(okDiff(diffContext(s, "r2", "r3"))).toMatchObject({
        system: { change: "changed" },
        tools: { change: "changed", names: { added: ["shell"], removed: ["Read"] } }
      });
      expect(okDiff(diffContext(s, "r3", "r4"))).toMatchObject({
        system: { change: "same" },
        tools: { change: "changed" }
      });
    }
    const long = "x".repeat(400);
    const cut = toView(
      mk(
        [
          snap("s1", { systemPrompt: `${long}a` }),
          req("r1", 1),
          snap("s2", { systemPrompt: `${long}b` }),
          req("r2", 2)
        ],
        { capabilities: ["systemPrompt"] }
      ),
      { maxString: 256 }
    );
    expect(okDiff(diffContext(cut, "r1", "r2")).system).toEqual({ change: "changed" });
  });

  it("keeps only the latest compaction summary across consecutive unshadowed compactions", () => {
    const t = mk(
      [
        u("p1", "one", { shadowedBy: "c1" }),
        ev("c1", { kind: "compaction", payload: { trigger: "auto", summary: "sum1" } }),
        ev("c2", { kind: "compaction", payload: { trigger: "auto", summary: "sum2" } }),
        req("r2", 20),
        ev("c3", { kind: "compaction", payload: { trigger: "auto", summary: "sum3" } }),
        req("r3", 30)
      ],
      { capabilities: CAPS }
    );
    const after3 = okRec(reconstruct(t, "r3"));
    expect(slotEventIds(slot(after3, "summary"))).toEqual(["c3"]);
    expect(after3.visibleIds).toEqual(["r2", "c3", "r3"]);
    expect(after3.removedIds).toEqual(["p1", "c1", "c2"]);
    expect(okDiff(diffContext(t, "r2", "r3")).slots.find((s) => s.name === "summary")).toMatchObject({
      added: ["c3"],
      removed: ["c2"]
    });
  });

  it("resolves duplicate event ids to the last occurrence in reconstruct and diffContext", () => {
    const t = mk([u("dup", "first"), req("r1", 10), u("mid", "middle"), u("dup", "second"), req("r2", 20)]);
    const rec = okRec(reconstruct(t, "dup"));
    expect(rec.visibleIds).toEqual(["dup", "r1", "mid", "dup"]);
    const d = okDiff(diffContext(t, "r1", "dup"));
    expect([d.beforeId, d.afterId, d.entered]).toEqual(["r1", "dup", ["mid"]]);
  });
});
