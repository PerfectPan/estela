import { createPricing } from "@rivus/agent-kit/cost";
import type { TranscriptEventKind } from "@rivus/agent-kit/transcript";
import { describe, expect, it } from "vite-plus/test";
import type { EventOf, Trace, TraceEvent, TraceEventPayloads } from "../src/schema/index.ts";
import { compact } from "../src/utils.ts";
import { toAtif } from "../src/export/atif.ts";
import { isLazyJsonArray, toOtlp, toOtlpStream, type OtlpSpan } from "../src/export/otlp.ts";

type Body = { [K in TranscriptEventKind]: { kind: K; payload: TraceEventPayloads[K] } }[TranscriptEventKind];
type Ex = Partial<Omit<TraceEvent, "id" | "seq" | "kind" | "payload" | "source">>;
const SRC = { file: "f", offset: 0, length: 10, line: 1 };
const CAPS: Trace["capabilities"] = ["requests", "usage", "compaction", "systemPrompt", "toolSchemas", "subagents"];
const T = { schema: "estela" as const, agent: "ta", session: { id: "s1" }, capabilities: CAPS, skipped: [] };
const pricing = {
  version: "p1",
  pricing: createPricing({ a: { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 2 } })
};
const pReq = { model: "a", usage: { inputTokens: 1e6, outputTokens: 1e5 } };

const ev = (id: string, body: Body, ex?: Ex): TraceEvent => ({ id, seq: 0, ts: 0, source: SRC, ...ex, ...body });
const u = (id: string, text: string, p?: TraceEventPayloads["user"], ex?: Ex) =>
  ev(id, { kind: "user", payload: { text, ...p } }, ex);
const asst = (id: string, text: string, ex?: Ex) => ev(id, { kind: "assistant", payload: { text } }, ex);
const tc = (id: string, callId: string, name: string, args?: unknown, ex?: Ex) =>
  ev(id, { kind: "tool_call", payload: compact({ callId, name, args }) }, ex);
const tr = (id: string, callId: string, output: string, p?: Partial<TraceEventPayloads["tool_result"]>, ex?: Ex) =>
  ev(id, { kind: "tool_result", payload: { callId, output, ...p } }, ex);
const req = (id: string, requestId: string, payload: EventOf<"request">["payload"] = {}, ex?: Ex) =>
  ev(id, { kind: "request", payload }, { requestId, ...ex });
const mk = (events: TraceEvent[], over?: Partial<Trace>): Trace => ({
  ...T,
  agents: [{ id: "main" }],
  ...over,
  events: events.map((e, seq) => ({ ...e, seq, ts: seq }))
});

describe("toAtif", () => {
  it("maps steps, compaction boundaries, copied context, summaries, hooks/args/orphans, and subagents", () => {
    const sh = { shadowedBy: "e6" };
    const r1 = {
      model: "m",
      usage: { inputTokens: 30, outputTokens: 12 },
      modelCalls: 3,
      granularity: "turn" as const,
      responseId: "rp1"
    };
    const agents = [{ id: "main" }, { id: "sub", parentId: "main", spawnEventId: "t2", title: "Helper" }];
    const list: TraceEvent[] = [
      ev("s0", { kind: "system", payload: { type: "prompt_snapshot", systemPrompt: "Be nice." } }),
      u("e1", "Fix", { meta: true }),
      tc("e2", "c1", "read", "ls", sh),
      tr("e3", "c1", "ok", undefined, sh),
      req("e4", "r1", r1),
      asst("e5", "Reading.", { requestId: "r1" }),
      ev("h1", { kind: "hook", payload: { type: "tool", name: "Pre", exitCode: 0 } }),
      ev("d1", { kind: "system", payload: { type: "turn_duration", durationMs: 42 } }),
      ev("e6", { kind: "compaction", payload: { trigger: "auto", preTokens: 1000, postTokens: 100 } }),
      u("e7", "Next"),
      tc("t2", "sp", "Task", { p: 1 }, { requestId: "r2" }),
      tr("o2", "sp", "done", undefined, { requestId: "r2" }),
      asst("e8", "Done.", { requestId: "r2" }),
      req("e9", "r2", { model: "m", usage: { inputTokens: 10, outputTokens: 5 } }),
      u("b1", "help", undefined, { agentId: "sub" }),
      asst("b2", "Sub.", { agentId: "sub", requestId: "q2" }),
      req("b3", "q2", { model: "cm" }, { agentId: "sub" })
    ];
    const atif = toAtif(mk(list, { agents }));
    expect([atif.schema_version, atif.session_id, atif.steps.map((s) => s.step_id)]).toEqual([
      "ATIF-v1.8",
      "s1",
      [1, 2, 3, 4, 5, 6]
    ]);
    expect(atif.agent).toEqual({ name: "ta", version: "unknown", model_name: "m" });
    const [sys, u1, ag, k, u2, a2] = atif.steps;
    expect(sys).toMatchObject({ source: "system", message: "Be nice." });
    expect(u1).toMatchObject({
      source: "user",
      message: "Fix",
      is_copied_context: true,
      extra: { estela: { flags: ["meta"], eventIds: ["e1"] } }
    });
    expect(ag).toMatchObject({
      source: "agent",
      message: "Reading.",
      is_copied_context: true,
      llm_call_count: 3,
      metrics: {
        prompt_tokens: 30,
        completion_tokens: 12,
        extra: { estela: { responseId: "rp1", granularity: "turn", modelCalls: 3 } }
      }
    });
    expect(ag?.extra?.estela).toMatchObject({
      requestId: "r1",
      turnDurationMs: 42,
      hooks: [{ type: "tool", name: "Pre", exitCode: 0 }]
    });
    expect(ag?.tool_calls ?? ag?.observation ?? u2?.is_copied_context ?? a2?.is_copied_context).toBeUndefined();
    expect(k).toMatchObject({
      source: "system",
      message: "Context compaction performed",
      extra: { context_management: { type: "compaction", boundary: "replace" } }
    });
    expect(atif.subagent_trajectories).toMatchObject([
      { trajectory_id: "sub", session_id: "s1", agent: { name: "ta" } }
    ]);
    expect(atif.subagent_trajectories![0]!.steps.map((s) => s.message)).toEqual(["help", "Sub."]);
    expect(a2?.observation?.results).toEqual([
      { source_call_id: "sp", content: "done" },
      { source_call_id: "sp", subagent_trajectory_ref: [{ trajectory_id: "sub", session_id: "s1" }] }
    ]);
    expect(atif.final_metrics).toEqual({ total_prompt_tokens: 40, total_completion_tokens: 17, total_steps: 6 });

    const c = ev("c1", { kind: "compaction", payload: { trigger: "auto", summaryEventId: "s1" } });
    expect(
      toAtif(mk([u("u1", "Go"), u("s1", "Sum.", { compactSummary: true }), c])).steps.find(
        (s) => s.extra?.context_management
      )
    ).toMatchObject({
      message: "Sum.",
      observation: { results: [{ content: "Sum." }] }
    });
    expect(toAtif(mk([tc("t1", "c1", "run", "ls")])).steps[0]?.tool_calls).toMatchObject([
      { arguments: { input: "ls" } }
    ]);
    expect(toAtif(mk([tr("t1", "g", "late", { orphan: true })])).steps[0]?.observation?.results).toEqual([
      { content: "late", extra: { estela: { orphan: true } } }
    ]);
    expect(() => toAtif(mk([]))).toThrow("No events an ATIF step can come from");
    expect(toAtif(mk([], { session: { id: "s1", systemPrompt: "Sys." } })).steps).toMatchObject([
      { source: "system", message: "Sys." }
    ]);
    const userSpawn = toAtif(
      mk([u("u1", "Delegate"), asst("a-sub", "Done.", { agentId: "sub" })], {
        agents: [{ id: "main" }, { id: "sub", parentId: "main", spawnEventId: "u1" }]
      })
    );
    expect(userSpawn.steps[0]?.observation?.results).toEqual([
      { subagent_trajectory_ref: [{ trajectory_id: "sub", session_id: "s1" }] }
    ]);
  });

  it("prices steps, subagents, and hidden requests, and omits totals when unpriced or unconfigured", () => {
    const agents = [{ id: "main" }, { id: "sub", parentId: "main", spawnEventId: "sp" }];
    const full = toAtif(
      mk(
        [
          u("u", "go"),
          req("r1", "q1", pReq),
          tc("sp", "sp", "Task", undefined, { requestId: "q1" }),
          req("r2", "q2", pReq, { agentId: "sub" }),
          asst("a2", "done", { requestId: "q2", agentId: "sub" })
        ],
        { agents }
      ),
      { pricing }
    );
    expect([
      full.steps[1]?.metrics?.cost_usd,
      full.subagent_trajectories?.[0]?.final_metrics?.total_cost_usd,
      full.final_metrics?.total_cost_usd
    ]).toEqual([expect.closeTo(2, 10), expect.closeTo(2, 10), expect.closeTo(4, 10)]);
    expect(full.extra?.estela?.pricing).toEqual({ version: "p1", unpricedRequests: 0 });
    expect(full.notes).toContain("list price");

    const [unk, sh] = [{ model: "unk", usage: { inputTokens: 10, outputTokens: 1 } }, { shadowedBy: "c" }];
    const hid = [
      u("u", "go", undefined, sh),
      req("r1", "q1", pReq, sh),
      req("r2", "q2", unk, sh),
      ev("c", { kind: "compaction", payload: { trigger: "auto" } }),
      u("u2", "a"),
      req("r3", "q3", pReq)
    ];
    const h = toAtif(mk(hid, { agents }), { pricing });
    expect([h.final_metrics?.total_cost_usd, h.extra?.estela?.pricing]).toEqual([
      undefined,
      { version: "p1", unpricedRequests: 1 }
    ]);
    expect(
      toAtif(
        mk(
          hid.filter((e) => e.id !== "r2"),
          { agents }
        ),
        { pricing }
      ).final_metrics?.total_cost_usd
    ).toBeCloseTo(4, 10);

    const part = toAtif(mk([u("u", "go"), req("r1", "q1", pReq), u("u2", "a"), req("r2", "q2", unk)], { agents }), {
      pricing
    });
    expect([
      part.steps[3]?.metrics?.prompt_tokens,
      part.steps[3]?.metrics?.cost_usd ?? part.final_metrics?.total_cost_usd
    ]).toEqual([10, undefined]);
    const none = toAtif(mk([u("u", "go"), req("r1", "q1", pReq)], { agents }));
    expect(
      none.steps[1]?.metrics?.cost_usd ?? none.final_metrics?.total_cost_usd ?? none.extra?.estela?.pricing
    ).toBeUndefined();
  });
});

describe("toOtlp", () => {
  const spansOf = (t: Trace) => toOtlp(t).resourceSpans[0]!.scopeSpans[0]!.spans;
  const attr = (s: OtlpSpan, k: string) =>
    s.attributes?.find((e) => e.key === k)?.value as Record<string, unknown> | undefined;
  const json = (s: OtlpSpan, k: string): unknown => JSON.parse(String(attr(s, k)?.stringValue));

  it("writes GenAI spans with reconstructed surface/compaction, failed tools, subagents, and deterministic ids", () => {
    const sh = { requestId: "r1", shadowedBy: "c1" };
    const u1 = { inputTokens: 30, outputTokens: 12, cacheReadTokens: 8, cacheWriteTokens: 2, reasoningTokens: 4 };
    const r1 = {
      model: "m",
      responseId: "resp_1",
      finishReason: "end_turn",
      startedAt: 1000,
      durationMs: 250,
      usage: u1
    };
    const spans = spansOf(
      mk([
        ev("s1", {
          kind: "system",
          payload: { type: "prompt_snapshot", systemPrompt: "Be nice.", tools: [{ name: "ls" }] }
        }),
        u("e1", "List"),
        tc("e2", "c1", "ls", { path: "." }, sh),
        tr("e3", "c1", "a.txt", undefined, sh),
        asst("e4", "Done.", sh),
        req("e5", "r1", r1),
        u("e6", "Now"),
        req("e7", "r2", { model: "m", usage: { inputTokens: 20 } }),
        ev("c1", { kind: "compaction", payload: { trigger: "auto" } }),
        u("e8", "Go"),
        req("e9", "r3", { model: "m", usage: { inputTokens: 10 } })
      ])
    );
    expect(spans.map((s) => s.name)).toEqual(["invoke_agent ta", "chat m", "chat m", "chat m", "execute_tool ls"]);
    const [root, first, second, third, tool] = spans as [OtlpSpan, OtlpSpan, OtlpSpan, OtlpSpan, OtlpSpan];
    expect([root.parentSpanId, first.parentSpanId, tool.parentSpanId]).toEqual([undefined, root.spanId, first.spanId]);
    expect([root.traceId, root.spanId]).toEqual([
      expect.stringMatching(/^[0-9a-f]{32}$/),
      expect.stringMatching(/^[0-9a-f]{16}$/)
    ]);
    expect([root.startTimeUnixNano, first.startTimeUnixNano, first.endTimeUnixNano]).toEqual([
      "0001000000",
      "1000000000",
      "1250000000"
    ]);
    expect(Object.fromEntries(first.attributes!.map((a) => [a.key, a.value]))).toMatchObject({
      "gen_ai.operation.name": { stringValue: "chat" },
      "gen_ai.request.model": { stringValue: "m" },
      "gen_ai.response.id": { stringValue: "resp_1" },
      "gen_ai.response.finish_reasons": { arrayValue: { values: [{ stringValue: "end_turn" }] } },
      "gen_ai.usage.input_tokens": { intValue: "30" },
      "gen_ai.usage.output_tokens": { intValue: "12" },
      "gen_ai.usage.cache_read.input_tokens": { intValue: "8" },
      "gen_ai.usage.cache_write.input_tokens": { intValue: "2" },
      "gen_ai.usage.reasoning.output_tokens": { intValue: "4" }
    });
    expect([attr(tool, "gen_ai.tool.name"), attr(tool, "gen_ai.tool.call.id")]).toEqual([
      { stringValue: "ls" },
      { stringValue: "c1" }
    ]);
    expect([json(tool, "gen_ai.tool.call.arguments"), json(tool, "gen_ai.tool.call.result")]).toEqual([
      { path: "." },
      "a.txt"
    ]);
    expect(json(first, "gen_ai.input.messages")).toEqual([
      { role: "user", parts: [{ type: "text", content: "List" }] }
    ]);
    expect(json(first, "gen_ai.output.messages")).toEqual([
      { role: "assistant", parts: [{ type: "tool_call", id: "c1", name: "ls", arguments: { path: "." } }] },
      { role: "assistant", parts: [{ type: "text", content: "Done." }] }
    ]);
    expect([
      json(first, "gen_ai.system_instructions"),
      json(first, "gen_ai.tool.definitions"),
      attr(first, "gen_ai.conversation.compacted")
    ]).toEqual([[{ type: "text", content: "Be nice." }], [{ name: "ls" }], undefined]);
    expect((json(second, "gen_ai.input.messages") as { role: string }[]).map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
      "user"
    ]);
    expect(attr(third, "gen_ai.conversation.compacted")).toEqual({ boolValue: true });
    expect(
      (json(third, "gen_ai.input.messages") as { parts: { content: string }[] }[]).map((m) => m.parts[0]?.content)
    ).toEqual(["List", "Now", "Go"]);

    const failed = spansOf(mk([tc("t1", "c1", "run", {}), tr("t2", "c1", "boom", { isError: true })])).find((s) =>
      s.name.startsWith("execute_tool")
    )!;
    expect(failed.status).toEqual({ code: 2, message: "boom" });

    const agents = [{ id: "main" }, { id: "sub", parentId: "main", spawnEventId: "t1", title: "Helper" }];
    const evs: TraceEvent[] = [
      u("u1", "Go"),
      tc("t1", "c1", "Task", {}, { requestId: "g1" }),
      tr("t2", "c1", "done", undefined, { requestId: "g1" }),
      req("r1", "g1", { model: "m" }),
      u("b1", "help", undefined, { agentId: "sub" }),
      req("b2", "g2", { model: "m" }, { agentId: "sub" })
    ];
    const s = (agent: string, id: string) => spansOf(mk(evs, { agent, session: { id }, agents }));
    const [a1, b, other] = [s("claude-code", "a"), s("claude-code", "b"), s("codex", "a")];
    expect([a1.length, a1.map((x) => [x.traceId, x.spanId])]).toEqual([
      5,
      s("claude-code", "a").map((x) => [x.traceId, x.spanId])
    ]);
    const sub = a1.find((x) => x.name === "invoke_agent Helper")!;
    expect([sub.parentSpanId, attr(sub, "gen_ai.operation.name")]).toEqual([
      a1.find((x) => x.name === "execute_tool Task")!.spanId,
      { stringValue: "invoke_agent" }
    ]);
    expect(a1[0]!.traceId !== b[0]!.traceId && a1[0]!.traceId !== other[0]!.traceId).toBe(true);
    const ids = new Set(a1.map((x) => x.spanId));
    expect([ids.size, [...b, ...other].every((x) => !ids.has(x.spanId))]).toEqual([5, true]);
  });

  it("omits unrecorded ATIF timestamps, clamps OTLP span bounds, and streams identical OTLP spans", () => {
    const zeroTrace: Trace = {
      ...T,
      agents: [{ id: "main" }],
      events: [
        ev("u0", { kind: "user", payload: { text: "hi" } }),
        ev("r0", { kind: "request", payload: { model: "m", durationMs: -50 } }, { requestId: "q0" }),
        ev("t0", { kind: "tool_call", payload: { callId: "c", name: "sh" } }, { ts: 500 }),
        ev("o0", { kind: "tool_result", payload: { callId: "c", output: "ok" } }, { ts: 200 })
      ]
    };
    const atif = toAtif(zeroTrace);
    expect(atif.steps[0]?.timestamp).toBeUndefined();

    const otlp = toOtlp(zeroTrace);
    const spans = otlp.resourceSpans[0]!.scopeSpans[0]!.spans;
    for (const s of spans) {
      expect(BigInt(s.endTimeUnixNano) >= BigInt(s.startTimeUnixNano)).toBe(true);
    }
    const streamed = toOtlpStream(zeroTrace);
    const lazy = streamed.resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(isLazyJsonArray(lazy)).toBe(true);
    expect([...lazy.items()]).toEqual(spans);

    const noRecorded = toOtlp({
      ...T,
      agents: [{ id: "main" }],
      events: [ev("u0", { kind: "user", payload: { text: "hi" } })]
    });
    const only = noRecorded.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
    expect([only.startTimeUnixNano, only.endTimeUnixNano]).toEqual(["0000000000", "0000000000"]);
  });
});
