import type { Capability, Lane, SourcePointer, TranscriptEventKind } from "@rivus/agent-kit/transcript";
import type * as z from "zod/mini";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { assertTrace, isTrace, traceEventSchema, traceSchema } from "./index.ts";
import { payloadSchemas, type Trace, type TraceEvent, type TraceEventPayloads, type TraceSession } from "./types.ts";

const SRC = { file: "f", offset: 0, length: 1, line: 1 };
const T = { schema: "estela", agent: "a", session: { id: "s" }, capabilities: [], agents: [], events: [], skipped: [] };
const ev = (over?: Record<string, unknown>) => ({
  id: "e",
  seq: 0,
  ts: 1,
  kind: "user",
  payload: {},
  source: SRC,
  ...over
});
const t = (over?: Record<string, unknown>) => ({ ...T, ...over });
const accepts = (kind: string, payload: unknown) => traceEventSchema.safeParse(ev({ kind, payload })).success;

/** One payload per kind in the shape the kit's adapters write it, each with an undeclared extra field. */
const KIT_SHAPES: { [K in TranscriptEventKind]: TraceEventPayloads[K] } = {
  user: { text: "hi", meta: true, compactSummary: false, command: false, injected: false, continued: false, extra: 1 },
  assistant: { text: "reply", image: true, mediaType: "image/png", extra: [1] },
  reasoning: { text: "thinking", redacted: false, extra: null },
  tool_call: { callId: "c", name: "Bash", title: "Run", args: { command: "ls" }, extra: "x" },
  tool_result: { callId: "c", output: ["any"], isError: true, exitCode: 1, orphan: false, extra: {} },
  request: {
    model: "m",
    responseId: "r",
    startedAt: 1,
    durationMs: 2,
    finishReason: "stop",
    granularity: "turn",
    modelCalls: 2,
    usage: {
      inputTokens: 1,
      outputTokens: 2,
      totalTokens: 3,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheWrite1hTokens: 0,
      reasoningTokens: 0
    },
    usageByModel: { m: { usage: { inputTokens: 1 }, modelCalls: 2 } },
    extra: true
  },
  system: {
    type: "prompt_snapshot",
    text: "t",
    durationMs: 1,
    systemPrompt: "p",
    tools: [{ name: "Read" }],
    cliPrefix: "c"
  },
  compaction: { trigger: "auto", preTokens: 10, postTokens: 2, summaryEventId: "e2", extra: 0 },
  hook: { type: "hook_success", name: "PreToolUse:Bash", event: "PreToolUse", exitCode: 0, runs: [] },
  unknown: { type: "mystery", extra: "kept" }
};

describe("payload schemas, isTrace, and assertTrace", () => {
  it("accept every payload and outer kit type statically", () => {
    expectTypeOf<{ [K in TranscriptEventKind]: TraceEventPayloads[K] }>().toExtend<{
      [K in TranscriptEventKind]: z.input<(typeof payloadSchemas)[K]>;
    }>();
    expectTypeOf<[TraceEvent, Trace, Capability, Lane, SourcePointer, TraceSession]>().toExtend<
      [
        z.input<typeof traceEventSchema>,
        z.input<typeof traceSchema>,
        z.input<typeof traceSchema>["capabilities"][number],
        z.input<typeof traceSchema>["agents"][number],
        z.input<typeof traceEventSchema>["source"],
        z.input<typeof traceSchema>["session"]
      ]
    >();
  });

  it("accepts kit shapes and view fields, preserves extras, and rejects mismatched payloads", () => {
    for (const [kind, payload] of Object.entries(KIT_SHAPES)) {
      const parsed = traceEventSchema.safeParse(ev({ kind, payload }));
      expect([parsed.success, parsed.data?.payload], kind).toEqual([true, payload]);
    }
    const rejected: [string, unknown][] = [
      ["tool_call", { name: "Bash" }],
      ["tool_result", { output: "x" }],
      ["hook", { name: "PreToolUse" }],
      ["unknown", {}],
      ["request", { usage: { inputTokens: "12" } }],
      ["request", { usageByModel: { m: { modelCalls: 1 } } }],
      ["compaction", { trigger: "sometimes" }],
      ["user", { meta: "yes" }],
      ["system", { tools: {} }],
      ["user", []],
      ["user", "text"],
      ["tool_result", { callId: "c", $truncated: [[true]] }],
      ["system", { systemPromptSameAs: 1 }]
    ];
    expect(rejected.every(([k, p]) => !accepts(k, p))).toBe(true);
    expect(accepts("tool_result", { callId: "c", output: "x", $truncated: [["output"], ["nested", 0, "key"]] })).toBe(
      true
    );
    expect(
      accepts("system", {
        type: "prompt_snapshot",
        systemPromptSameAs: "e1",
        toolsSameAs: "e1",
        $truncated: [["systemPrompt"]]
      })
    ).toBe(true);
  });

  it("validates traces with isTrace/assertTrace, rejects malformed envelopes, and preserves identity/key order", () => {
    const valid = [
      t(),
      t({
        agentVersion: "1.0.0",
        session: { id: "s", title: "t", cwd: "/w", startedAt: 1, endedAt: 2 },
        capabilities: ["requests", "usage"],
        agents: [{ id: "main" }, { id: "sub", parentId: "main", spawnEventId: "e", title: "x", systemPrompt: "p" }],
        events: [ev({ agentId: "main", requestId: "r", shadowedBy: "c", original: { raw: true } })],
        skipped: [{ line: 3, file: "f", reason: "bad json" }]
      }),
      t({
        events: [ev({ kind: "request", payload: { model: "m", anything: [1, { deep: true }] } })],
        extra: "ignored"
      })
    ];
    expect(valid.every((v) => isTrace(v) && traceSchema.safeParse(v).success)).toBe(true);

    const { agent, ...noAgent } = T;
    const missingSrc = (["file", "offset", "length", "line"] as const).map((k) =>
      t({ events: [ev({ source: Object.fromEntries(Object.entries(SRC).filter(([n]) => n !== k)) })] })
    );
    const badFields: Record<string, unknown>[] = [
      { schema: "other" },
      { agent: { id: "demo" } },
      { session: { id: 1 } },
      { events: [ev({ kind: "nope" })] },
      { events: [ev({ source: { ...SRC, line: "1" } })] },
      { events: [ev({ source: undefined })] },
      { events: [ev({ payload: [] })] },
      { events: [ev({ payload: "x" })] },
      { capabilities: [1] },
      { capabilities: ["notACapability"] },
      { capabilities: "usage" },
      { agents: [{ parentId: "main" }] },
      { agents: [{ id: 1 }] },
      { agents: [{ id: "a", title: 1 }] },
      { agents: [{ id: "a", systemPrompt: {} }] },
      { agents: [{ id: "a", parentId: 2 }] },
      { skipped: [{ line: 1 }] },
      { skipped: [{ line: "1", file: "f", reason: "x" }] }
    ];
    const bad: unknown[] = [null, [], "estela", { ...noAgent, host: agent }, ...missingSrc, ...badFields.map(t)];
    expect(bad.every((v) => !isTrace(v))).toBe(true);

    const badEv = t({ events: [ev({ payload: { text: "hi" } }), ev({ kind: "tool_call", payload: { callId: "c" } })] });
    expect(isTrace(badEv)).toBe(false);
    expect(() => assertTrace(badEv, "load")).toThrow(new TypeError("load: events.1.payload.name: Invalid input"));
    expect(() => assertTrace("nope", "view")).toThrow(new TypeError("view: Invalid input"));

    const payload = { zeta: 1, callId: "c", alpha: 2, name: "Bash" };
    const value: unknown = t({ events: [ev({ kind: "tool_call", payload })] });
    assertTrace(value, "load");
    expect([isTrace(value), value.events[0]!.payload === payload, Object.keys(value.events[0]!.payload)]).toEqual([
      true,
      true,
      ["zeta", "callId", "alpha", "name"]
    ]);
  });
});
