import { fold, isTrace, reconstruct, summaryOf } from "@rivus/estela-kernel";
import { describe, expect, it } from "vite-plus/test";
import { toJsonSafe, toJsonSafeObject, toParsedJson, translateDimTimeline, type DimBranchEvent } from "./translate.ts";

const ev = (
  id: string,
  sequence: number | bigint,
  tag: string,
  data: Record<string, unknown>,
  create_at: number | bigint = 1000
): DimBranchEvent => {
  const [type = "", name = ""] = tag.split("/");
  return { id, sequence, create_at, type, name, data };
};

const CAPTURED: DimBranchEvent[] = [
  ev("ev-1", 1, "branch/start", {}, 1798284810645),
  ev(
    "ev-2",
    2,
    "input/message",
    { blocks: [{ type: "raw", text: '<dim-state source="x">hidden</dim-state>' }] },
    1798284810648
  ),
  ev("ev-18", 18n, "input/message", { user: { content: [{ type: "text", text: "Say hello" }] } }, 1798284810700n),
  ev("ev-28", 28, "step/model-start", { request_id: "req-1" }, 1798284810713),
  ev(
    "ev-32",
    32,
    "model/call",
    { request_id: "req-1", request: { modelId: "mock-model", system: "You are DimAgent.", tools: [{ name: "read" }] } },
    1798284810741
  ),
  ev("ev-33a", 33, "step/thinking", { request_id: "req-1", delta: "Thinking " }, 1798284810745),
  ev("ev-33b", 34, "step/thinking", { request_id: "req-1", delta: "about greeting..." }, 1798284810746),
  ev("ev-34a", 35, "step/text", { request_id: "req-1", delta: "Hello " }, 1798284810747),
  ev("ev-34b", 36, "step/text", { request_id: "req-1", delta: "from mock Dim!" }, 1798284810748),
  ev(
    "ev-35",
    37,
    "model/usage",
    { request_id: "req-1", usage: { promptTokens: 120, completionTokens: 15, totalTokens: 135, cacheReadTokens: 40 } },
    1798284810748
  ),
  ev("ev-36", 38, "step/model-output-end", { request_id: "req-1", finish_reason: "end_turn" }, 1798284810748)
];

describe("translateDimTimeline", () => {
  it("translates captured Dim events into a valid Trace with full reconstruct and bigint originals", () => {
    const { trace, rawById } = translateDimTimeline(CAPTURED, {
      sessionId: "s-cap",
      sessionConfig: { cwd: "/workspace/demo" }
    });
    expect(isTrace(trace)).toBe(true);
    expect(trace.agent).toBe("dim");
    expect(trace.session).toEqual({
      id: "s-cap",
      cwd: "/workspace/demo",
      startedAt: 1798284810645,
      endedAt: 1798284810748
    });
    expect(trace.capabilities).toEqual(["requests", "usage", "durations", "reasoning", "systemPrompt", "toolSchemas"]);
    expect(trace.events.map((e) => e.kind)).toEqual(["user", "system", "request", "reasoning", "assistant"]);
    expect(trace.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);

    const [user, snap, request, reasoning, assistant] = trace.events;
    expect(user?.kind === "user" && user.payload.text).toBe("Say hello");
    expect(snap?.kind === "system" && snap.payload.systemPrompt).toBe("You are DimAgent.");
    expect(reasoning?.kind === "reasoning" && reasoning.payload.text).toBe("Thinking about greeting...");
    expect(assistant?.kind === "assistant" && assistant.payload.text).toBe("Hello from mock Dim!");
    expect(request?.kind === "request" && request.payload).toEqual({
      granularity: "request",
      model: "mock-model",
      startedAt: 1798284810713,
      durationMs: 35,
      usage: { inputTokens: 120, outputTokens: 15, totalTokens: 135, cacheReadTokens: 40 },
      finishReason: "end_turn"
    });
    expect(summaryOf(fold(trace))).toMatchObject({
      turns: 1,
      requests: 1,
      inputTokens: 120,
      outputTokens: 15,
      durationMs: 35
    });

    const seen = reconstruct(trace, request!.id);
    expect(seen.completeness).toBe("partial");
    expect(seen.unavailable).toEqual(["summary"]);
    if (seen.completeness !== "unavailable") {
      expect(seen.slots.find((s) => s.name === "system")).toEqual({
        name: "system",
        status: "present",
        recordedBy: snap!.id
      });
      expect(seen.slots.find((s) => s.name === "tools")).toEqual({
        name: "tools",
        status: "present",
        recordedBy: snap!.id
      });
      const currentTurn = seen.slots.find((s) => s.name === "currentTurn");
      expect(currentTurn).toEqual({
        name: "currentTurn",
        status: "present",
        eventIds: [user!.id]
      });
    }
    expect(rawById.get(user!.id)).toMatchObject({ sequence: 18, create_at: 1798284810700 });
    expect(rawById.has(request!.id)).toBe(true);
  });

  it("deduplicates prompt snapshots, step/tool-use + step/tool-call, and tool results with compaction", () => {
    const events: DimBranchEvent[] = [
      ev("u1", 1, "input/message", { user: { content: "List files" } }, 100),
      ev(
        "c1",
        2,
        "model/call",
        { request_id: "r1", request: { modelId: "m1", system: "SYS", tools: [{ name: "glob" }] } },
        110
      ),
      ev(
        "tu1",
        3,
        "step/tool-use",
        { request_id: "r1", call: { id: "call-1", name: "glob", input: { pattern: "*.ts" } } },
        120
      ),
      ev(
        "tc1",
        4,
        "step/tool-call",
        {
          request_id: "r1",
          calls: [
            { id: "call-1", name: "glob", input: { pattern: "*.ts" } },
            { id: "call-2", name: "read", input: { path: "missing" } }
          ]
        },
        125
      ),
      ev(
        "tr1",
        5,
        "step/tool-result",
        {
          request_id: "r1",
          results: [
            { call_id: "call-1", result: { content: "a.ts", isError: false } },
            {
              call_id: "call-2",
              result: {
                content: [
                  { type: "text", text: "EN" },
                  { type: "text", text: "OENT" }
                ],
                isError: true
              }
            }
          ]
        },
        130
      ),
      ev(
        "tr1-dup",
        6,
        "step/tool-completed",
        { request_id: "r1", call_id: "call-1", result: { content: "dup", isError: false } },
        135
      ),
      ev("re1", 7, "step/model-output-end", { request_id: "r1", finish_reason: "tool_use" }, 140),
      ev("comp-run", 8, "context/compaction", { status: "running", trigger: "auto" }, 150),
      ev(
        "comp-done",
        9,
        "context/compaction",
        {
          status: "completed",
          diagnostics: { trigger: "auto", estimatedInputTokens: 9000, estimatedOutputTokens: 1500 }
        },
        160
      ),
      ev(
        "c2",
        10,
        "model/call",
        { request_id: "r2", request: { modelId: "m1", system: "SYS", tools: [{ name: "glob" }] } },
        170
      ),
      ev("re2", 11, "step/model-output-end", { request_id: "r2", finish_reason: "end_turn" }, 180)
    ];

    const { trace } = translateDimTimeline(events, { sessionId: "s-tools" });
    expect(isTrace(trace)).toBe(true);
    expect(trace.events.map((e) => e.kind)).toEqual([
      "user",
      "system",
      "request",
      "tool_call",
      "tool_call",
      "tool_result",
      "tool_result",
      "compaction",
      "request"
    ]);
    expect(trace.events.filter((e) => e.kind === "tool_call").map((e) => e.payload.callId)).toEqual([
      "call-1",
      "call-2"
    ]);
    const results = trace.events.filter((e) => e.kind === "tool_result");
    expect(results[0]?.payload).toMatchObject({ callId: "call-1", output: "a.ts", isError: false });
    expect(results[1]?.payload).toMatchObject({ callId: "call-2", output: "EN\nOENT", isError: true });
    expect(trace.capabilities).toEqual(["requests", "compaction", "compactionTokens", "systemPrompt", "toolSchemas"]);

    const comp = trace.events.find((e) => e.kind === "compaction");
    expect(comp?.kind === "compaction" && comp.payload).toEqual({ trigger: "auto", preTokens: 9000, postTokens: 1500 });
    expect(summaryOf(fold(trace)).failedTools).toBe(1);
    expect(fold(trace).hasShadowing).toBe(true);

    const seen = reconstruct(trace, trace.events.at(-1)!.id);
    expect(seen.completeness).not.toBe("unavailable");
    if (seen.completeness !== "unavailable") {
      expect(seen.removedIds).toContain("u1");
      expect(seen.removedIds).toContain("tu1");
      expect(seen.visibleIds).not.toContain("u1");
      expect(seen.visibleIds).toContain(comp!.id);
    }
  });

  it("maps retain_from through raw model/call id, keeps non-text errors, null serde fields, and unclosed requests", () => {
    const events: DimBranchEvent[] = [
      ev("u1", 1, "input/message", { user: { content: "old" } }, 100),
      ev(
        "mc1",
        2,
        "model/call",
        { request_id: "r-live", request: { modelId: "m1", system: "KEEP", tools: null } },
        110
      ),
      ev("comp", 3, "context/compaction", { status: "completed", trigger: null, retain_from: "mc1" }, 120),
      ev("tr-err", 4, "step/tool-completed", { call_id: "c1", result: { isError: true, error: "ENOENT" } }, 130),
      ev("ms", 5, "step/model-start", { request_id: "r-live" }, 140),
      ev(
        "mu",
        6,
        "model/usage",
        {
          request_id: "r-live",
          usage: {
            promptTokens: 10,
            completionTokens: 5,
            totalTokens: 15,
            cacheReadTokens: null,
            cacheWriteTokens: null,
            reasoningTokens: null
          }
        },
        150
      ),
      ev(
        "tr-obj",
        7,
        "step/tool-completed",
        { call_id: "c-obj", result: { content: { code: 2 }, isError: true } },
        160
      ),
      ev(
        "tu-a",
        8,
        "step/tool-call",
        { request_id: "r-a", call: null, calls: [{ id: "shared", name: "read", input: {} }] },
        170
      ),
      ev(
        "tr-a",
        9,
        "step/tool-result",
        { request_id: "r-a", call_id: "shared", results: null, result: { content: "A" } },
        180
      ),
      ev(
        "tu-b",
        10,
        "step/tool-use",
        { request_id: "r-b", call: { id: "shared", name: "read", input: {} }, calls: null },
        190
      ),
      ev(
        "tr-b",
        11,
        "step/tool-result",
        { request_id: "r-b", results: [{ call_id: "shared", result: { content: "B" } }] },
        200
      )
    ];

    const { trace } = translateDimTimeline(events, { sessionId: "s-edge" });
    expect(isTrace(trace)).toBe(true);
    expect(trace.events.find((e) => e.id === "u1")?.shadowedBy).toBe("comp");
    expect(trace.events.find((e) => e.id === "mc1:prompt")?.shadowedBy).toBeUndefined();
    expect(trace.events.find((e) => e.id === "tr-err")?.payload).toMatchObject({
      isError: true,
      output: { isError: true, error: "ENOENT" }
    });
    expect(trace.events.find((e) => e.id === "tr-obj")?.payload).toMatchObject({
      isError: true,
      output: { content: { code: 2 }, isError: true }
    });
    expect(trace.events.filter((e) => e.kind === "tool_call" && e.payload.callId === "shared")).toHaveLength(2);
    expect(
      trace.events.filter((e) => e.kind === "tool_result" && e.payload.callId === "shared").map((e) => e.payload.output)
    ).toEqual(["A", "B"]);
    const liveReq = trace.events.find((e) => e.kind === "request");
    expect(liveReq?.kind === "request" && liveReq.payload.durationMs).toBeUndefined();
    expect(trace.capabilities).not.toContain("durations");
  });

  it("returns an empty valid trace with no fabricated capabilities for an empty branch", () => {
    const { trace, rawById } = translateDimTimeline([], { sessionId: "empty-session" });
    expect(isTrace(trace)).toBe(true);
    expect(trace.events).toEqual([]);
    expect(trace.capabilities).toEqual([]);
    expect(trace.session).toEqual({ id: "empty-session" });
    expect(rawById.size).toBe(0);
  });
});

describe("toJsonSafe", () => {
  it("keeps __proto__ as an own property, drops undefined keys, and converts bigint and non-finite numbers", () => {
    const input = JSON.parse('{"__proto__":{"polluted":true},"ok":1,"skip":null}') as Record<string, unknown>;
    input.drop = undefined;
    const safe = toJsonSafeObject(input);
    expect(Object.prototype.hasOwnProperty.call(safe, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(safe, "__proto__")?.value).toEqual({ polluted: true });
    expect(Object.getPrototypeOf(safe)).toBe(Object.prototype);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect("drop" in safe).toBe(false);
    expect(safe.ok).toBe(1);
    expect(safe.skip).toBeNull();

    const huge = 10n ** 400n;
    expect(toJsonSafe(42n)).toBe(42);
    expect(toJsonSafe(huge)).toBe(huge.toString());
    expect(toJsonSafe(Number.POSITIVE_INFINITY)).toBeNull();
    expect(toJsonSafe(Number.NaN)).toBeNull();
  });

  it("handles nested arrays/objects and keeps own __proto__ in toParsedJson while rejecting non-JSON values", () => {
    const raw = JSON.parse('{"__proto__":{"polluted":true},"list":[1,"a",true,null,{"k":2}]}') as unknown;
    const parsed = toParsedJson(raw);
    expect(parsed).toEqual(raw);
    expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(parsed, "__proto__")?.value).toEqual({ polluted: true });
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();

    expect(() => toParsedJson(new Date(0))).toThrow(TypeError);
    expect(() => toParsedJson(new Map([["a", 1]]))).toThrow(TypeError);
    expect(() => toParsedJson([1, Symbol("x")])).toThrow(TypeError);
    expect(() => toParsedJson(() => 1)).toThrow(TypeError);
  });

  it("reorders 150k+ events without call stack overflow", () => {
    const events: DimBranchEvent[] = [];
    for (let i = 0; i < 150_000; i++) {
      events.push(ev(`u${i}`, i + 1, "input/message", { user: { content: "hi" } }, 100 + i));
    }
    events.push(
      ev("out", 150_001, "step/text", { request_id: "big", delta: "reply" }, 200_000),
      ev("call", 150_002, "model/call", { request_id: "big", request: { modelId: "m1" } }, 200_001),
      ev("end", 150_003, "step/model-output-end", { request_id: "big", finish_reason: "end_turn" }, 200_002)
    );
    const { trace } = translateDimTimeline(events, { sessionId: "s-big" });
    const reqIdx = trace.events.findIndex((e) => e.kind === "request");
    const outIdx = trace.events.findIndex((e) => e.kind === "assistant");
    expect(reqIdx).toBeGreaterThan(-1);
    expect(outIdx).toBe(reqIdx + 1);
    expect(trace.events.at(-1)?.seq).toBe(trace.events.length);
  });
});
