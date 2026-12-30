import { createPricing } from "@rivus/agent-kit/cost";
import type { TranscriptEventKind } from "@rivus/agent-kit/transcript";
import { describe, expect, it } from "vite-plus/test";
import { priceTrace } from "../src/cost/price-trace.ts";
import type { EventOf, Trace, TraceEvent, TraceEventPayloads } from "../src/schema/index.ts";
import { compact } from "../src/utils.ts";
import { projectBottlenecks } from "../src/projection/bottlenecks.ts";
import { compareSessions, type Reading } from "../src/projection/compare-sessions.ts";
import { eventMatcher } from "../src/projection/event-search.ts";
import { downsample, fold, summaryOf } from "../src/projection/fold.ts";
import { projectLanes, projectRequests } from "../src/projection/timeline.ts";
import { pairedTokensPerSecond, requestTokensPerSecond, tokensPerSecond } from "../src/projection/tokens-per-second.ts";
import { pairToolResults } from "../src/projection/tool-results.ts";
import { foldHookRuns, hiddenAfterCompaction, projectTurns } from "../src/projection/turns.ts";

type Body = { [K in TranscriptEventKind]: { kind: K; payload: TraceEventPayloads[K] } }[TranscriptEventKind];
type Ex = Partial<Omit<TraceEvent, "kind" | "payload">> & { line?: number };
type Payload = EventOf<"request">["payload"];
const SRC = { file: "0", offset: 0, length: 1, line: 1 };
const B = { id: "e", seq: 0, ts: 1, source: SRC };
const CAPS: Trace["capabilities"] = ["requests", "usage", "durations", "compaction", "compactionTokens", "subagents"];
const T = { schema: "estela" as const, agent: "fx", session: { id: "s" }, capabilities: CAPS, skipped: [] };
const pricing = { version: "fx", pricing: createPricing({ m: { input: 1, output: 10, cacheRead: 1, cacheWrite: 1 } }) };
const [MAX, MIN] = [Number.MAX_VALUE, Number.MIN_VALUE];

const on = <K extends TranscriptEventKind>(kind: K, payload: TraceEventPayloads[K]) => ({ kind, payload });
const ev = (id: string, body: Body, ex?: Ex): TraceEvent => {
  const { line, ...rest } = ex ?? {};
  return { id, seq: 0, ts: 1, source: line ? { ...SRC, line } : SRC, ...body, ...rest };
};
const req = (id: string, payload: Payload = {}, ex?: Ex) => ev(id, on("request", payload), ex) as EventOf<"request">;
const tc = (id: string, ts = 2, name = "Run", callId = id, agentId?: string) =>
  ev(id, on("tool_call", { name, callId }), { ts, ...(agentId ? { agentId } : {}) }) as EventOf<"tool_call">;
const tr = (callId: string, ts = 1, output?: unknown, isError?: boolean, id = `o-${callId}`, agentId?: string) =>
  ev(id, on("tool_result", { callId, output, isError }), {
    ts,
    ...(agentId ? { agentId } : {})
  }) as EventOf<"tool_result">;
// mk gives every event its own log record unless the event names a line; `fold` and `projectTurns` count turns per record.
const mk = (events: TraceEvent[], over?: Partial<Trace>): Trace => ({
  ...T,
  agents: [{ id: "main" }],
  ...over,
  events: events.map((e, seq) => ({
    ...e,
    seq,
    source: e.source.line !== 1 ? e.source : { ...e.source, line: seq + 1 }
  }))
});
const user = (id: string) => ev(id, on("user", {}));
const hook = (id: string) => ev(id, on("hook", { type: "hook" }));
const dur = (id: string, durationMs: number) => ev(id, on("system", { type: "turn_duration", durationMs }));
// A request with only the recorded fields: an absent figure leaves no key.
const rt = (output?: number, durationMs?: number, granularity?: Payload["granularity"], input?: number) =>
  req("r", compact({ usage: compact({ inputTokens: input, outputTokens: output }), durationMs, granularity }));
// [outputTokens, durationMs] pairs as one numeric row; 5e-324 and 1.7976931348623157e308 are MIN_VALUE and MAX_VALUE.
const pairs = (row: number[]) => Array.from({ length: row.length / 2 }, (_, i) => [row[2 * i]!, row[2 * i + 1]!]);
// One object per line: every own entry as `key=value` in key order, so a wide expectation stays one line.
const oneLine = (o: object) =>
  Object.entries(o)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(" ");

describe("timeline, turns, fold, tokensPerSecond, and eventMatcher", () => {
  it("projects requests, lanes, turns, hook runs, and hidden events", () => {
    const agents = [{ id: "main" }, { id: "sub", parentId: "main", spawnEventId: "t1", title: "Helper" }];
    const r1 = { model: "m", usage: { inputTokens: 100, outputTokens: 10 }, durationMs: 2000 };
    // A `turn` aggregate records output and duration but is rated and paired as no request.
    const r2 = { model: "m", usage: { outputTokens: 85 }, durationMs: 2000, granularity: "turn" as const };
    const specs: [string, Body, Ex?][] = [
      ["pre", on("system", { text: "setup" })],
      ["p1", on("user", { text: "Fix it" }), { line: 2 }],
      ["p1b", on("user", { text: "and test" }), { line: 2 }],
      ["r1", on("request", r1), { requestId: "r1" }],
      ["a1", on("assistant", { text: "ok" }), { requestId: "r1", shadowedBy: "k1" }],
      ["t1", on("tool_call", { callId: "c1", name: "bash" }), { requestId: "r1", shadowedBy: "k1" }],
      ["h1", on("hook", { type: "hook" })],
      ["h2", on("hook", { type: "hook" })],
      ["x1", on("tool_result", { callId: "c1", isError: true })],
      ["s1", on("user", { text: "Sub task" }), { agentId: "sub" }],
      ["r2", on("request", r2), { agentId: "sub", requestId: "r2" }],
      ["k1", on("compaction", { trigger: "auto", preTokens: 1000, postTokens: 100 })],
      ["h3", on("hook", { type: "hook" })],
      ["inj", on("user", { text: "<env>", injected: true })],
      ["p2", on("user", { text: "Next" })],
      ["r3", on("request", { usage: { inputTokens: 40 }, durationMs: 7 }), { requestId: "r3" }],
      ["d2", on("system", { type: "turn_duration", durationMs: 500 })]
    ];
    const trace = mk(
      specs.map(([id, b, ex], i) => ev(id, b, { ts: i * 10, ...ex })),
      { agents }
    );

    // Exactly the recorded numbers: no key for what the log does not say.
    expect(projectRequests(trace).map(oneLine)).toEqual([
      "id=r1 seq=3 ts=30 agentId=main eventIds=a1,t1 model=m inputTokens=100 outputTokens=10 durationMs=2000 tokensPerSecond=5",
      "id=r2 seq=10 ts=100 agentId=sub eventIds= model=m granularity=turn outputTokens=85 durationMs=2000",
      "id=r3 seq=15 ts=150 agentId=main eventIds= inputTokens=40 durationMs=7"
    ]);
    // A request is rated by its own output tokens over its own duration, only when both are usable and it is whole.
    const rate = (...a: Parameters<typeof rt>) => projectRequests(mk([rt(...a)]))[0]!;
    const rates: [number | undefined, number | undefined, Payload["granularity"]?][] = [
      [85, 2000],
      [85, undefined],
      [undefined, 2000],
      [85, 0],
      [85, 2000, "turn"],
      [85, 2000, "session"],
      [85, 2000, "request"]
    ];
    expect(rates.map(([o, d, g]) => rate(o, d, g).tokensPerSecond)).toEqual([42.5, ...Array(5).fill(undefined), 42.5]);
    expect(oneLine(rate(85))).toBe("id=r seq=0 ts=1 agentId=main eventIds= outputTokens=85");

    const lane = (t: Trace) =>
      projectLanes(t).map((l) =>
        oneLine({
          ...l,
          ...("requests" in l ? { requests: l.requests.map((r) => r.id), markers: l.markers.map(oneLine) } : {})
        })
      );
    expect(lane(trace)).toEqual([
      "id=main depth=0 status=available requests=r1,r3 markers=kind=prompt eventId=p1 ts=10,kind=failed-tool eventId=x1 ts=80 callId=c1 name=bash,kind=compaction eventId=k1 ts=110 trigger=auto preTokens=1000 postTokens=100,kind=prompt eventId=p2 ts=140",
      "id=sub depth=1 parentId=main spawnEventId=t1 title=Helper status=available requests=r2 markers=kind=prompt eventId=s1 ts=90"
    ]);
    // Compaction tokens the agent did not record stay out; a lane seen only on events is added under the main lane.
    expect(
      lane(
        mk([ev("k", on("compaction", {}), { ts: 0 }), ev("o", on("assistant", {}), { agentId: "orphan", ts: 10 })], {
          agents: []
        })
      )
    ).toEqual([
      "id=main depth=0 status=available requests= markers=kind=compaction eventId=k ts=0",
      "id=orphan depth=1 status=available requests= markers="
    ]);
    // A subagent whose log the session records but could not read is unavailable and carries no events.
    const lost = [
      { id: "main" },
      { id: "lost", parentId: "main", unavailable: true },
      { id: "kept", parentId: "main" }
    ];
    expect(lane(mk([ev("u", on("user", { text: "go" }))], { agents: lost }))).toEqual([
      "id=main depth=0 status=available requests= markers=kind=prompt eventId=u ts=1",
      "id=lost depth=1 parentId=main status=unavailable",
      "id=kept depth=1 parentId=main status=available requests= markers="
    ]);
    // Same-lane sequential callId reuse keeps each result paired to its own preceding tool call.
    const reused = mk([
      ev("tc1", on("tool_call", { callId: "x", name: "read" }), { ts: 1 }),
      ev("tr1", on("tool_result", { callId: "x", output: "fail", isError: true }), { ts: 2 }),
      ev("tc2", on("tool_call", { callId: "x", name: "write" }), { ts: 3 }),
      ev("tr2", on("tool_result", { callId: "x", output: "ok" }), { ts: 4 })
    ]);
    expect(lane(reused)).toEqual([
      "id=main depth=0 status=available requests= markers=kind=failed-tool eventId=tr1 ts=2 callId=x name=read"
    ]);
    // Overlapping calls with the same callId remain ambiguous and omit the tool name.
    const overlap = mk([
      ev("tc1", on("tool_call", { callId: "x", name: "read" }), { ts: 1 }),
      ev("tc2", on("tool_call", { callId: "x", name: "write" }), { ts: 2 }),
      ev("tr1", on("tool_result", { callId: "x", output: "err", isError: true }), { ts: 3 }),
      ev("tr2", on("tool_result", { callId: "x", output: "ok" }), { ts: 4 })
    ]);
    expect(lane(overlap)).toEqual([
      "id=main depth=0 status=available requests= markers=kind=failed-tool eventId=tr1 ts=3 callId=x"
    ]);

    const turns = projectTurns(trace);
    // Row for row: `h:` joins one hook run's events.
    expect(
      turns.map((t) => [
        t.index,
        t.promptEventId,
        t.startTs,
        t.endTs,
        t.eventIds,
        t.rows.map((r) => (r.type === "hooks" ? `h:${r.eventIds.join("+")}` : r.eventId)).join(",")
      ])
    ).toEqual([
      [0, undefined, 0, 0, ["pre"], "pre"],
      [
        1,
        "p1",
        10,
        130,
        ["p1", "p1b", "r1", "a1", "t1", "h1", "h2", "x1", "s1", "r2", "k1", "h3", "inj"],
        "p1,p1b,r1,a1,t1,h:h1+h2,x1,s1,r2,k1,h:h3,inj"
      ],
      [2, "p2", 140, 160, ["p2", "r3", "d2"], "p2,r3,d2"]
    ]);
    expect(turns.map((t) => t.totals)).toEqual([
      { events: 1, requests: 0, failedTools: 0 },
      {
        events: 13,
        requests: 2,
        inputTokens: 100,
        outputTokens: 95,
        failedTools: 1,
        durationMs: 4000,
        tokensPerSecond: 5
      },
      { events: 3, requests: 1, inputTokens: 40, failedTools: 0, durationMs: 500 }
    ]);

    const [p, p2] = [user("p"), user("p2")];
    const totalsOf = (...events: TraceEvent[]) => projectTurns(mk(events)).map((t) => t.totals);
    // Unpaired requests and aggregates stay out of both sums; the marker sets wall-clock `durationMs` and nothing else.
    expect(
      totalsOf(
        p,
        req("a", { usage: { outputTokens: 100 }, durationMs: 1000 }),
        req("b", { usage: { outputTokens: 300 }, durationMs: 3000 }),
        req("c", { usage: { outputTokens: 1000 } }),
        req("t", { usage: { outputTokens: 1000 }, durationMs: 10, granularity: "turn" }),
        p2,
        req("r", { usage: { outputTokens: 5 }, durationMs: 100 }),
        dur("d", 60_000)
      )
    ).toEqual([
      { events: 5, requests: 4, outputTokens: 2400, failedTools: 0, durationMs: 4010, tokensPerSecond: 100 },
      { events: 3, requests: 1, outputTokens: 5, failedTools: 0, durationMs: 60_000, tokensPerSecond: 50 }
    ]);
    // Request durations stand in when no turn has a marker; a turn without a paired request is not rated; no events, no turns.
    expect([
      totalsOf(p, req("r", { durationMs: 3 }), req("r2", { durationMs: 4 })),
      totalsOf(p, req("r", { usage: { outputTokens: 10 } }), dur("d", 60_000)),
      totalsOf()
    ]).toEqual([
      [{ events: 3, requests: 2, failedTools: 0, durationMs: 7 }],
      [{ events: 3, requests: 1, outputTokens: 10, failedTools: 0, durationMs: 60_000 }],
      []
    ]);
    // Only consecutive hooks fold into one run.
    expect(foldHookRuns(mk([hook("a"), hook("b"), user("c"), hook("d")]).events)).toEqual([
      { type: "hooks", eventIds: ["a", "b"], count: 2 },
      { type: "event", eventId: "c" },
      { type: "hooks", eventIds: ["d"], count: 1 }
    ]);
    expect([
      [...hiddenAfterCompaction(trace)],
      [...hiddenAfterCompaction(trace, "r2")],
      [...hiddenAfterCompaction(trace, "k1")],
      hiddenAfterCompaction(trace, "missing").size
    ]).toEqual([["a1", "t1"], [], ["a1", "t1"], 0]);
  });

  it("folds metrics with capability gating, computes tokensPerSecond, and searches events safely", () => {
    const f = (list: Trace["capabilities"], ...events: TraceEvent[]) => fold(mk(events, { capabilities: list }));
    const UD: Trace["capabilities"] = ["usage", "durations"];
    // No declared capability, no number for it.
    const bare = f(
      [],
      user("u"),
      req("r", { usage: { inputTokens: 3, outputTokens: 1 }, durationMs: 5 }),
      tr("c", 1, undefined, true)
    );
    expect([bare.turns, bare.failedTools, ...Array(5).fill(undefined)]).toEqual([
      1,
      1,
      bare.requests,
      bare.inputTokens,
      bare.outputTokens,
      bare.durationMs,
      bare.contextShape
    ]);

    // A turn is one real main-lane prompt, counted once per log record: u and u-block share line 1.
    const u = (id: string, p: TraceEventPayloads["user"] = {}, ex?: Ex) => ev(id, on("user", p), ex);
    const prompts = [
      u("u"),
      u("m", { meta: true }),
      u("c", { compactSummary: true }),
      u("k", { command: true }),
      u("i", { injected: true }),
      u("s", {}, { agentId: "child" }),
      u("u-block"),
      u("n", { continued: true }, { line: 3 }),
      u("v", {}, { line: 2 })
    ];
    expect(
      fold({
        ...T,
        capabilities: [],
        agents: [{ id: "main" }, { id: "child", parentId: "main" }],
        events: prompts.map((e, seq) => ({ ...e, seq }))
      }).turns
    ).toBe(2);

    // Turn durations when the agent records them, else the sum of per-call request durations.
    expect([
      f(["durations"], rt(undefined, 7), dur("t", 40)).durationMs,
      f(["durations"], rt(undefined, 7)).durationMs
    ]).toEqual([40, 7]);
    const shape = f(["requests", "usage"], ...Array.from({ length: 121 }, (_, i) => rt(1, undefined, undefined, i)));
    expect([
      shape.requests,
      shape.inputTokens,
      shape.contextShape?.length,
      shape.contextShape?.[0],
      shape.contextShape?.[119],
      downsample([1, 2, 3], 10)
    ]).toEqual([121, 7260, 120, 0, 120, [1, 2, 3]]);

    // Output tokens over their own milliseconds, summed: never the mean of the rates.
    const skewed = [rt(10, 100), rt(10, 9900)];
    expect([
      f(UD, rt(100, 2000), rt(50, 1000)).tokensPerSecond,
      f(UD, rt(100, 1000), rt(300, 3000)).tokensPerSecond,
      f(UD, ...skewed).tokensPerSecond
    ]).toEqual([50, 100, 2]);
    expect(
      [f(["usage"], ...skewed), f(["durations"], ...skewed), f([], ...skewed)].map((s) => s.tokensPerSecond)
    ).toEqual([undefined, undefined, undefined]);
    // Only a whole request with usable output tokens and its own positive duration pairs; a turn duration never does.
    const mixed = f(
      UD,
      rt(100, 2000),
      rt(50, 1000),
      rt(1000),
      rt(undefined, 5000, undefined, 5),
      rt(1000, 0),
      rt(1000, -1),
      rt(-5, 100),
      rt(Number.NaN, 100),
      rt(Infinity, 100),
      rt(1000, Infinity),
      rt(1000, 10, "turn"),
      rt(1000, 10, "session"),
      rt(10, 1000, "request"),
      dur("d", 500_000)
    );
    expect([mixed.tokensPerSecond, mixed.durationMs]).toEqual([40, 500_000]);
    // Nothing paired, or a finite rate that overflows: no rate, also after a JSON round trip.
    const none = f(UD, rt(100), rt(100, 10, "turn"), dur("d", 500));
    const overflow = JSON.parse(JSON.stringify(summaryOf(f(UD, rt(10, 1e-308)))));
    expect([
      none.tokensPerSecond,
      f(UD).tokensPerSecond,
      "tokensPerSecond" in summaryOf(none),
      "tokensPerSecond" in overflow
    ]).toEqual([undefined, undefined, false, false]);
    expect(f(UD, rt(0, 500)).tokensPerSecond).toBe(0);
    const rated = f(UD, rt(100, 2000), rt(50, 1000));
    expect([
      summaryOf(rated).tokensPerSecond,
      summaryOf({ turns: 1 }),
      summaryOf({ turns: 1, tokensPerSecond: 0 }),
      summaryOf({ turns: 1, tokensPerSecond: 42.5 }),
      ...[Infinity, -Infinity, Number.NaN, -1].map((b) => summaryOf({ turns: 1, tokensPerSecond: b }))
    ]).toEqual([
      50,
      { turns: 1 },
      { turns: 1, tokensPerSecond: 0 },
      { turns: 1, tokensPerSecond: 42.5 },
      ...Array(4).fill({ turns: 1 })
    ]);

    expect([tokensPerSecond(85, 2000), tokensPerSecond(0, 1000), tokensPerSecond(0, 1e-308)]).toEqual([42.5, 0, 0]);
    // A numeric row as text: the formatter would give each of its 26 numbers a line.
    const NO_RATE =
      "NaN,1000,-1,1000,Infinity,1000,-Infinity,1000,100,NaN,100,0,100,-5,100,Infinity,100,-Infinity,1,1e-308,10,4.9e-324,1.7976931348623157e308,1,1.7976931348623157e308,1000"
        .split(",")
        .map(Number);
    expect([
      tokensPerSecond(undefined, 1000),
      tokensPerSecond(100, undefined),
      ...pairs(NO_RATE).map(([o, d]) => tokensPerSecond(o, d))
    ]).toEqual(Array(15).fill(undefined));
    expect([
      requestTokensPerSecond(req("r", { usage: { outputTokens: 42, reasoningTokens: 7 }, durationMs: 1000 })),
      requestTokensPerSecond(rt(42, 1000, "request"))
    ]).toEqual([42, 42]);
    expect(
      [rt(undefined, 1000), rt(42, 0), rt(42, 1e-308), rt(42, 1000, "turn"), rt(42, 1000, "session")].map((e) =>
        requestTokensPerSecond(e)
      )
    ).toEqual(Array(5).fill(undefined));
    const rate = (...rs: EventOf<"request">[]) => pairedTokensPerSecond(rs);
    expect([
      rate(rt(10, 100), rt(10, 9900)),
      rate(rt(1000), rt(undefined, 1000), rt(1000, 1000, "turn"), rt(1000, 1000, "session"), rt(30, 500)),
      rate(rt(0, 500))
    ]).toEqual([2, 60, 0]);
    expect([
      rate(),
      rate(rt(1)),
      rate(rt(10, 1e-308)),
      rate(rt(1, MIN)),
      rate(rt(MAX, 1000), rt(MAX, 1000)),
      rate(rt(100, MAX), rt(100, MAX))
    ]).toEqual(Array(6).fill(undefined));

    const literal = "💫Über修复[.*](a|b)?^$+{1}\\";
    const text = `İ😀 ${literal} end`;
    const m = eventMatcher(literal.toUpperCase())!;
    expect(m.find({ ...B, kind: "assistant", payload: { text } })).toBe(text);
    expect(m.pattern.exec(text)).toMatchObject({ 0: literal, index: 4 });
    expect([
      eventMatcher(".*")!.find({ ...B, kind: "user", payload: { text: "anything" } }),
      eventMatcher(" \t "),
      eventMatcher("")
    ]).toEqual([undefined, undefined, undefined]);

    const cases: [TraceEvent, string | undefined][] = [
      [{ ...B, kind: "user", payload: { text: "prompt item" } }, "prompt item"],
      [{ ...B, kind: "assistant", payload: { text: "reply item" } }, "reply item"],
      [{ ...B, kind: "reasoning", payload: { text: "reasoning item", redacted: false } }, "reasoning item"],
      [{ ...B, kind: "tool_call", payload: { name: "GetItem", callId: "a" } }, "GetItem"],
      [{ ...B, kind: "tool_call", payload: { name: "tool", callId: "b", title: "item title" } }, "item title"],
      [{ ...B, kind: "tool_result", payload: { callId: "a", output: "item output" } }, "item output"],
      [{ ...B, kind: "system", payload: { systemPrompt: "system item" } }, "system item"],
      [{ ...B, kind: "system", payload: { tools: [{ name: "ReadItem" }] } }, "ReadItem"],
      [{ ...B, kind: "system", payload: { text: "notice item" } }, "notice item"],
      [{ ...B, kind: "request", payload: { model: "model-item" } }, "model-item"],
      [{ ...B, kind: "request", payload: { finishReason: "item-stop" } }, "item-stop"],
      [{ ...B, kind: "hook", payload: { type: "hook", name: "item-hook" } }, "item-hook"],
      [{ ...B, kind: "unknown", payload: { type: "item-type" } }, "item-type"],
      [{ ...B, kind: "user", payload: { compactSummary: true, text: "Item summary" } }, "Item summary"],
      [{ ...B, kind: "compaction", payload: { trigger: "manual", summaryEventId: "item-id" } }, undefined]
    ];
    expect(cases.map(([e]) => eventMatcher("item")!.find(e))).toEqual(cases.map(([, x]) => x));
    expect(eventMatcher("manual")!.find(cases.at(-1)![0])).toBe("manual");
    const args = { argv: ["read", 'a\\b"c'], options: { 修复: true, limit: 17 }, missing: null };
    for (const e of [
      ev("c", on("tool_call", { callId: "c", name: "run", args })),
      ev("c", on("tool_result", { callId: "c", output: [null, args] }))
    ]) {
      expect(['a\\b"c', "修复", "true", "17"].map((h) => eventMatcher(h)!.find(e))).toEqual([
        'a\\b"c',
        "修复",
        "true",
        "17"
      ]);
      expect([eventMatcher("a\\\\b")!.find(e), eventMatcher("read a")!.find(e)]).toEqual([undefined, undefined]);
    }
    const priv = { ...B, id: "secret", source: { ...SRC, file: "secret" }, original: "secret" };
    const hidden: TraceEvent[] = [
      { ...priv, kind: "reasoning", payload: { redacted: true, text: "secret" } },
      { ...priv, kind: "tool_result", payload: { callId: "secret", $truncated: [["output", "secret"]] } },
      { ...priv, kind: "user", payload: { image: true } },
      { ...priv, kind: "system", payload: { systemPromptSameAs: "secret", toolsSameAs: "secret" } }
    ];
    expect(hidden.map((e) => eventMatcher("secret")!.find(e))).toEqual(Array(4).fill(undefined));
  });
});

describe("pairToolResults, projectBottlenecks, and compareSessions", () => {
  const sum = (...events: TraceEvent[]) => {
    const t = mk(events, { capabilities: [], agents: [] });
    return projectBottlenecks(t, priceTrace(t, pricing));
  };

  it("pairs tool results, measures bottlenecks across lanes, and ranks non-aggregate requests", () => {
    const pc = (id: string, agentId?: string, callId = "s") => tc(id, 2, "Read", callId, agentId);
    const pr = (id: string, agentId?: string, callId = "s") => tr(callId, 1, undefined, undefined, id, agentId);
    const pairs = (events: TraceEvent[]) => {
      const { byCall, unpaired } = pairToolResults(mk(events, { agents: [{ id: "root" }] }));
      return { matched: [...byCall].map(([a, b]) => `${a.id}:${b.id}`), unmatched: unpaired.map((e) => e.id) };
    };
    const orp = pr("orphan");
    orp.payload.orphan = true;
    // Log order and lane, sequential reuse accepted, extra and explicit orphans left alone.
    expect(
      pairs([
        pr("early"),
        pc("a"),
        pc("b", "sub"),
        pr("b1", "sub"),
        orp,
        pr("a1", "root"),
        pr("extra"),
        pc("c", "root"),
        pr("c1")
      ])
    ).toEqual({ matched: ["b:b1", "a:a1", "c:c1"], unmatched: ["early", "orphan", "extra"] });
    // No guess between overlapping calls or between matching prefixes of shortened ids.
    const [sc, sr] = [pc("short"), pr("short-result")];
    sc.payload.$truncated = [["callId"]];
    sr.payload.$truncated = [["callId"]];
    expect(
      pairs([
        pc("a"),
        pc("b"),
        pr("one"),
        pr("two"),
        sc,
        pr("prefix"),
        pc("c"),
        sr,
        pr("complete"),
        pc("empty", "root", ""),
        pr("blank", "root", "")
      ])
    ).toEqual({ matched: ["c:complete"], unmatched: ["one", "two", "prefix", "short-result", "blank"] });

    const [nested, blank, cut] = [tr("n", 9, ["你"]), tr("e1", 12, ""), tc("cut", 2)];
    nested.payload.$truncated = [["output", 0]];
    blank.payload.$truncated = [["other"]];
    cut.payload.$truncated = [["name"]];
    const bad = [
      [0, 50],
      [-1, 3],
      [7, 4],
      [10, 10],
      [10, Infinity],
      [Number.NaN, 60]
    ] as const;
    const s = sum(
      { ...tc("a", 10), shadowedBy: "k" },
      tc("b", 20),
      tr("b", 40, "abc", true),
      tr("a", 60, "中文😀", true),
      tc("c", 70, "Run", "c", "sub"),
      tr("c", 70, undefined, undefined, "o-c", "sub"),
      tc("pend", 80),
      tr("orphan", 90, "skip", true),
      tc("d", 100, "run"),
      tc("t1", 1, "Trunc"),
      tr("t1", 5, "1234567"),
      tc("n", 5, "Trunc"),
      nested,
      tc("e1", 10, "Empty"),
      blank,
      tc("e2", 20, "Empty"),
      tr("e2", 30, null),
      ...bad.flatMap(([sTs, eTs], i) => [tc(`z${i}`, sTs, "Bad"), tr(`z${i}`, eTs)]),
      cut,
      tr("cut", 5)
    );
    expect([...s.tools.keys()]).toEqual(["Run", "run", "Trunc", "Empty", "Bad", undefined]);
    // Each metric is measured over only the pairs that recorded it.
    expect(s.tools.get("Run")).toMatchObject({
      status: "paired",
      first: { id: "a" },
      calls: 4,
      paired: 3,
      failures: { status: "some", count: 2, rate: 2 / 3, first: { id: "o-b" } },
      timing: { count: 2, totalMs: 70, averageMs: 35, maxMs: 50, slowest: { id: "a" } },
      output: { count: 2, bytes: 13, shortened: false, largestBytes: 10, largest: { id: "o-a" } }
    });
    // An unpaired tool has no failures, timing or output at all.
    expect(s.tools.get("run")).toEqual({ status: "unpaired", first: expect.anything(), calls: 1, paired: 0 });
    expect(s.tools.get("Trunc")).toMatchObject({
      timing: { count: 2, totalMs: 8, averageMs: 4, maxMs: 4, slowest: { id: "t1" } },
      output: { count: 2, bytes: 14, shortened: true, largestBytes: 7, largest: { id: "o-t1" } }
    });
    // Empty text is zero bytes and structured output counts as compact UTF-8 JSON.
    expect(s.tools.get("Empty")).toMatchObject({
      status: "paired",
      failures: { status: "none", count: 0, rate: 0 },
      output: { count: 1, bytes: 0, shortened: false }
    });
    // Every invalid timing is dropped without dropping the pair.
    expect(s.tools.get("Bad")).toMatchObject({ paired: 6, timing: undefined, output: undefined });
    // A shortened name is never attributed to its prefix.
    expect([s.tools.get(undefined)?.calls, s.unpairedResults, s.unpairedFailures]).toEqual([1, 1, 1]);

    const r = sum(
      req("s", { model: "m", granularity: "session", usage: { inputTokens: 1000, outputTokens: 1000 } }),
      req("a", { model: "m", usage: { inputTokens: 500, outputTokens: 20 }, durationMs: 42 }),
      req("b", { model: "other", usage: { inputTokens: 800, outputTokens: 1 } }, { agentId: "sub" }),
      req("a", { model: "m", usage: { outputTokens: 99 }, durationMs: 42 }),
      req("t", { model: "m", granularity: "turn", durationMs: 100 })
    );
    expect([r.tools.size, r.version, r.requests, r.aggregates]).toEqual([0, "fx", 3, 2]);
    expect(r.peaks).toMatchObject({
      usd: { count: 1, value: 0.0007, event: { seq: 1 } },
      input: { count: 2, value: 800, event: { id: "b" } },
      output: { count: 3, value: 99, event: { seq: 3 } },
      duration: { count: 2, value: 42, event: { seq: 1 } }
    });
    expect(sum(req("m", {}), req("bad", { usage: { inputTokens: -1 }, durationMs: Infinity })).peaks).toEqual({
      usd: undefined,
      input: undefined,
      output: undefined,
      duration: undefined
    });
    const z = sum(req("free", { usage: { inputTokens: 0, outputTokens: 0 }, durationMs: 0 }));
    expect([z.peaks.duration, z.peaks.usd?.value, z.peaks.output?.value, sum(tr("only", 8)).unpairedResults]).toEqual([
      undefined,
      0,
      0,
      1
    ]);
  });

  it("compares sessions across totals, partial coverage, aggregates, duration bases, and tool rows", () => {
    const val = (r: Reading) => (r.status === "unavailable" ? undefined : r.value);
    const part = (r: Reading) => (r.status === "complete" ? undefined : r.partial);
    const NA = { status: "unavailable" };
    const cmpCaps: Trace["capabilities"] = ["requests", "usage", "durations", "compaction", "subagents"];
    const mkC = (...events: TraceEvent[]) => mk(events, { capabilities: cmpCaps, agents: [{ id: "root" }] });
    const cmp = (a: Trace, b: Trace) => compareSessions(a, b, pricing);
    const cr = (i?: number, o?: number, f: Payload = {}) =>
      req("e", compact({ model: "m", usage: { inputTokens: i, outputTokens: o }, ...f }));
    const pair = (n: string, ts: number, out?: string, err?: boolean) => [tc(n, 10, n), tr(n, ts, out, err, "e")];

    // One price table for both snapshots; the direction survives swapping.
    const u = { ...B, kind: "user", payload: { text: "go" } } as const;
    const a = mkC(u, cr(1000, 10, { durationMs: 1000 }));
    a.session = { id: "a", title: "Alpha", cwd: "/w", startedAt: 42 };
    a.agentVersion = "2.1";
    const b = mkC(u, u, cr(2000, 30, { durationMs: 2000 }), cr(500, 10, { durationMs: 500 }));
    b.agents.push({ id: "child", parentId: "root" });
    const snap = structuredClone([a, b]);
    const d = cmp(a, b);
    expect(d.a).toMatchObject({ agent: "fx", agentVersion: "2.1", title: "Alpha", cwd: "/w", startedAt: 42 });
    const ds = Object.fromEntries(Object.entries(d.totals).map(([k, v]) => [k, v.delta]));
    expect(ds).toMatchObject({
      turns: 1,
      requests: 1,
      input: 1500,
      output: 30,
      duration: 1500,
      speed: 6,
      compactions: 0,
      subagents: 1
    });
    expect([d.a.models, d.version, d.totals.cache.delta, d.totals.speed]).toEqual([
      ["m"],
      "fx",
      undefined,
      { a: { status: "complete", value: 10 }, b: { status: "complete", value: 16 }, delta: 6 }
    ]);
    expect([d.peaks.input.delta, d.peaks.duration.delta, d.totals.usd.delta]).toEqual([
      1000,
      1000,
      expect.closeTo(0.0018, 9)
    ]);
    const rev = cmp(b, a);
    expect([rev.totals.input.delta, rev.totals.usd.delta, cmp(a, b), a, b]).toEqual([
      -1500,
      -d.totals.usd.delta!,
      d,
      snap[0],
      snap[1]
    ]);

    // Real zeroes differ from missing capabilities, fields and invalid input.
    const z = mkC(cr(0, 0, { durationMs: 1 }));
    const noCaps = mkC(cr(800, 50, { durationMs: 5 }));
    noCaps.capabilities = ["reasoning"];
    noCaps.session.startedAt = 1e30;
    const zd = cmp(z, noCaps);
    expect([zd.a.unique, zd.b.unique, zd.b.startedAt, zd.b.context.input]).toEqual([
      cmpCaps,
      ["reasoning"],
      undefined,
      [undefined]
    ]);
    expect((["input", "output", "speed", "compactions", "subagents"] as const).map((k) => zd.totals[k])).toEqual(
      Array(5).fill({ a: { status: "complete", value: 0 }, b: NA })
    );
    expect(zd.totals.usd).toEqual({
      a: { status: "complete", value: 0 },
      b: { status: "unavailable", partial: { recorded: 0, total: 1 } }
    });
    expect([zd.totals.requests.b, zd.totals.failedTools.a, zd.peaks.input.b, cmp(z, mkC()).totals.usd.b]).toEqual(
      Array(4).fill(NA)
    );
    const bad = cmp(z, mkC(cr(-1, Infinity, { durationMs: -1 }), cr(10, 5)));
    // An invalid duration leaves the reading unavailable with no valid record out of the two requests.
    expect((["input", "output", "duration"] as const).map((k) => [bad.totals[k].b, bad.totals[k].delta])).toEqual([
      [NA, undefined],
      [NA, undefined],
      [{ status: "unavailable", partial: { recorded: 0, total: 2 } }, undefined]
    ]);

    // Partial recorded values and unpriced counts show, and never a delta.
    const hit = cr(0, 0, { usage: { inputTokens: 1000, cacheReadTokens: 400, outputTokens: 2 }, durationMs: 100 });
    const miss = cr(3000, 1, { model: "unknown" });
    const p = cmp(mkC(hit, miss, cr(1)), mkC(hit));
    expect([p.a.models, val(p.totals.usd.a), val(p.totals.cache.a), p.totals.input.delta, p.peaks.usd.delta]).toEqual([
      ["m", "unknown"],
      expect.closeTo(0.00102, 9),
      0.4,
      -3001,
      undefined
    ]);
    expect([part(p.totals.usd.a), part(p.totals.output.a)]).toEqual([
      { recorded: 1, total: 3 },
      { recorded: 2, total: 3 }
    ]);
    expect((["usd", "cache", "duration", "speed", "output"] as const).map((k) => p.totals[k].delta)).toEqual(
      Array(5).fill(undefined)
    );
    const other = cr(1, 1, { usage: { inputTokens: 100, cacheReadTokens: 70, outputTokens: 1 } });
    expect(cmp(mkC(hit), mkC(other)).totals.cache.delta).toBeCloseTo(0.3);
    expect(cmp(mkC(miss), mkC(miss)).totals.usd).toEqual({
      a: { status: "unavailable", partial: { recorded: 0, total: 1 } },
      b: { status: "unavailable", partial: { recorded: 0, total: 1 } }
    });

    // A shortened model prefix is not priced, and invalid usage does not cancel a real charge.
    const shortM = cr(2000, 8);
    shortM.payload.$truncated = [["model"]];
    const split = cr(3000, 9, {
      model: undefined,
      usageByModel: { m: { usage: { inputTokens: 3000, outputTokens: 9 } } }
    });
    split.payload.$truncated = [["usageByModel", "m"]];
    const good = cr(1000, 1);
    const g = cmp(mkC(shortM, split, cr(-100, 100), good), mkC(good));
    expect([val(g.totals.usd.a), part(g.totals.usd.a), part(g.peaks.usd.a)]).toEqual([
      expect.closeTo(0.00101, 9),
      { recorded: 1, total: 4 },
      { recorded: 1, total: 4 }
    ]);
    expect([g.totals.usd.delta, g.peaks.usd.delta, shortM.payload.model]).toEqual([undefined, undefined, "m"]);
    const cut = cmp(mkC(shortM, split), mkC(good));
    // Neither request of `a` is priced, so its cost is unavailable and says that 0 of 2 were.
    expect([cut.a.models, cut.totals.input.delta, cut.totals.usd.a]).toEqual([
      [],
      -4000,
      { status: "unavailable", partial: { recorded: 0, total: 2 } }
    ]);

    // Main-lane gaps and compactions stay in log order; peaks include children but never aggregates.
    const k = { ...B, kind: "compaction", payload: {} } as const;
    const turnAgg = cr(90_000, 10_000, { granularity: "turn", modelCalls: 3, durationMs: 8888 });
    const sessAgg = cr(70_000, 1000, {
      granularity: "session",
      usageByModel: { other: { usage: { inputTokens: 70_000, outputTokens: 1000 } } }
    });
    const agg = cmp(
      mkC(
        cr(400, 10),
        { ...cr(500, 80), agentId: "child" },
        { ...k, agentId: "child" },
        cr(undefined, 7),
        turnAgg,
        k,
        cr(0, 1),
        sessAgg
      ),
      mkC(sessAgg)
    );
    expect([agg.a.context, agg.b.context.input, agg.a.aggregates, agg.b.models]).toEqual([
      { input: [400, undefined, 0], compactions: [2] },
      [],
      2,
      ["m", "other"]
    ]);
    expect(agg.totals.requests).toEqual({ a: { status: "complete", value: 4 }, b: NA });
    expect([val(agg.peaks.input.a), val(agg.peaks.output.a)]).toEqual([500, 80]);
    // `a` rates none of its 4 requests; `b` has only an aggregate, so nothing is counted and no partial is due.
    const gap = { status: "unavailable", partial: { recorded: 0, total: 4 } };
    expect([agg.peaks.duration.a, agg.peaks.usd.b, agg.totals.speed.a]).toEqual([gap, NA, gap]);

    // Turn clocks are not subtracted from request time.
    const r = cr(2, 1, { durationMs: 100 });
    const bs = cmp(mkC(r, { ...B, kind: "system", payload: { type: "turn_duration", durationMs: 400 } }), mkC(r));
    expect([
      bs.a.durationBasis,
      bs.b.durationBasis,
      bs.peaks.duration.delta,
      val(bs.totals.duration.a),
      val(bs.totals.duration.b),
      bs.totals.duration.delta
    ]).toEqual(["turn", "request", 0, 400, 100, undefined]);

    // Exact tool names match across lanes; an absent tool stays missing; unmatched failures count apart.
    const short = tr("x", 30, "visible", undefined, "e");
    short.payload.$truncated = [["output"]];
    const ta = mkC(
      ...pair("Read", 30, "字", true),
      tc("run", 10, "run"),
      tr("orphan", 40, "", true, "e"),
      tc("x", 10, "x"),
      short,
      tc("", 10, ""),
      ...pair("y", 10),
      ...pair("y", 20, "ok")
    );
    const tb = mkC(
      ...pair("Read", 60, ""),
      tc("Run", 10, "Run"),
      ...pair("x", 40, "visible"),
      tc("", 10, ""),
      ...pair("y", 20, "ok")
    );
    const td = cmp(ta, tb);
    // Tool rows are the names both sessions record, whichever side comes first.
    const names = (t: [Trace, Trace]) => cmp(...t).tools.map((row) => row.name);
    const both: [Trace, Trace][] = [
      [ta, tb],
      [tb, ta]
    ];
    expect(both.map(names)).toEqual([both, both].map(() => ["y", "Read", "x", undefined, "Run", "run"]));
    const by = (n?: string) => td.tools.find((row) => row.name === n)!;
    expect(by("Read")).toMatchObject({
      calls: { delta: 0 },
      paired: { delta: 0 },
      failures: { delta: -1 },
      failureRate: { delta: -1 },
      elapsed: { delta: 30 },
      bytes: { delta: -3 }
    });
    expect([
      val(by("Read").bytes.a),
      val(by("Read").bytes.b),
      td.a.unpairedResults,
      td.totals.failedTools.delta
    ]).toEqual([3, 0, 1, -2]);
    expect(by("Run")).toMatchObject({
      calls: { a: NA, b: { value: 1 } },
      paired: { b: { value: 0 } },
      failures: { b: NA }
    });
    // A shortened measurement is partial; a whole one is complete and says nothing about shortening.
    expect([by("run").calls.b, by("x").bytes.a, by("x").bytes.b]).toEqual([
      NA,
      { status: "partial", value: 7, shortened: true },
      { status: "complete", value: 7 }
    ]);
    // Shortened, incomplete and unidentified measurements carry no difference.
    expect([
      part(by("y").bytes.a),
      part(by("y").elapsed.a),
      by("x").bytes.delta,
      by("y").bytes.delta,
      by(undefined).calls.delta
    ]).toEqual([{ recorded: 1, total: 2 }, { recorded: 1, total: 2 }, undefined, undefined, undefined]);
  });

  it("scopes failed-tool names by lane and clamps out-of-order turn bounds", () => {
    const trace = mk(
      [
        tc("c-main", 10, "MainTool", "dup-call", "main"),
        tc("c-sub", 20, "SubTool", "dup-call", "sub"),
        tr("dup-call", 30, "boom", true, "r-main", "main"),
        tr("dup-call", 40, "fail", true, "r-sub", "sub")
      ],
      { agents: [{ id: "main" }, { id: "sub", parentId: "main" }] }
    );
    const lanes = projectLanes(trace);
    const mainMarker = lanes.find((l) => l.id === "main");
    const subMarker = lanes.find((l) => l.id === "sub");
    expect(mainMarker?.status === "available" && mainMarker.markers).toEqual([
      { kind: "failed-tool", eventId: "r-main", ts: 30, callId: "dup-call", name: "MainTool" }
    ]);
    expect(subMarker?.status === "available" && subMarker.markers).toEqual([
      { kind: "failed-tool", eventId: "r-sub", ts: 40, callId: "dup-call", name: "SubTool" }
    ]);

    const turns = projectTurns(
      mk([
        ev("u1", on("user", { text: "go" }), { ts: 5000 }),
        ev("a1", on("assistant", { text: "mid" }), { ts: 0 }),
        ev("a2", on("assistant", { text: "earlier" }), { ts: 2000 })
      ])
    );
    expect(turns).toHaveLength(1);
    expect([turns[0]!.startTs, turns[0]!.endTs]).toEqual([2000, 5000]);
  });
});
