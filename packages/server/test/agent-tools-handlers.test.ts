import type { EventDetail, SessionListRow } from "@rivus/estela-core";
import type { ReconstructResult, Trace } from "@rivus/estela-kernel";
import { redact, redactText } from "@rivus/agent-kit/redact";
import { TraceIds } from "@rivus/estela-core";
import { diffContext, snapshotPricing } from "@rivus/estela-kernel";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { FIELD_CHARS, jsonChars, pageWithin, RESULT_CHARS, shown, type CutPath } from "../src/agent-tools/bounds.ts";
import { diffContextResult } from "../src/agent-tools/context-diff.ts";
import { listEvents } from "../src/agent-tools/event-list.ts";
import { eventResult, surfaceResult } from "../src/agent-tools/event-read.ts";
import * as inp from "../src/agent-tools/inputs.ts";
import { sessionCost } from "../src/agent-tools/session-cost.ts";
import { listSessionPage, type SessionSource } from "../src/agent-tools/session-list.ts";
import {
  listRequests,
  sessionSummary,
  type RequestItem,
  type SessionSummaryResult,
  type TurnItem
} from "../src/agent-tools/trace-reads.ts";
import { withinDirectory } from "../src/catalog/rows.ts";
import { asstEv, ev, reqEv, traceOf, userEv } from "./support/helpers.ts";

const HOME = ["", "Users", "alice"].join("/");
const plain = { value: <T>(v: T) => v, text: (t: string) => t };
const kit = { value: <T>(v: T) => redact(v, { home: HOME }), text: (t: string) => redactText(t, { home: HOME }) };
const openIds = (t: Trace) => new TraceIds(t, () => true);
const snap = (id: string, seq: number, sp: string, tools: string[]) =>
  ev("system", id, seq, { type: "prompt_snapshot", systemPrompt: sp, tools: tools.map((name) => ({ name })) });

describe("agent-tools unit suite", () => {
  it("bounds text surrogate-safely, paginates within size, and validates strict tool input schemas", () => {
    const r = { value: <T>(v: T) => v, text: (t: string) => t.replaceAll(HOME, "~") };
    expect(shown("ab\u{1F600}", 3, r)).toEqual({ text: "ab", cut: true });
    expect(shown(`${HOME}/x`, 4, r)).toEqual({ text: "~/x", cut: false });
    expect(pageWithin([0, 1, 2, 3, 4], { offset: 1, limit: 2 }, (x) => x, 0)).toEqual({ items: [1, 2], nextOffset: 3 });
    const big = ["a", "b", "c"].map((c) => c.repeat(40));
    expect(pageWithin(big, { offset: 0, limit: 3 }, (x) => x, 0, 90)).toEqual({
      items: [big[0], big[1]],
      nextOffset: 2
    });
    expect(pageWithin(big, { offset: 0, limit: 3 }, (x) => x, 0, 10).items).toEqual([big[0]]);

    const evSchema = inp.inputJsonSchema(inp.getEventInput);
    expect(evSchema).toMatchObject({ type: "object", additionalProperties: false, required: ["eventId"] });
    expect(evSchema).not.toHaveProperty("$schema");
    const costSchema = inp.inputJsonSchema(inp.sessionCostInput);
    expect(costSchema).toMatchObject({ properties: { groupBy: { enum: ["summary", "turn", "request"] } } });
    expect(inp.parseToolInput("t", inp.listSessionsInput, undefined)).toEqual({});
    expect(inp.parseToolInput("t", inp.listEventsInput, { offset: 100_200, turn: 100_200 })).toEqual({
      offset: 100_200,
      turn: 100_200
    });
    const bad: [Parameters<typeof inp.parseToolInput>[1], unknown, string][] = [
      [inp.listSessionsInput, { since: "yesterday" }, "ISO 8601"],
      [inp.listEventsInput, { kind: "bogus" }, "expected one of user"],
      [inp.sessionCostInput, { groupBy: "lane" }, "expected one of"],
      [inp.listEventsInput, { offset: -1 }, "non-negative"],
      [inp.sessionCostInput, { offset: 1.5 }, "non-negative"]
    ];
    for (const [schema, raw, msg] of bad) {
      expect(() => inp.parseToolInput("t", schema, raw)).toThrow(msg);
    }
  });

  it("filters, waits for summaries, and redacts before clipping in listSessionPage", async () => {
    const [DAY, T0] = [86_400_000, Date.UTC(2026, 10, 1)];
    type Ready = Extract<SessionListRow, { state: "ready" }>;
    const base = (traceId: string, lastActiveAt = T0) => ({
      traceId,
      agent: "claude-code",
      lastActiveAt,
      sizeBytes: 10
    });
    const ready = (id: string, f?: Partial<Ready>): SessionListRow => ({ ...base(id), state: "ready", ...f });
    const cwds: Record<string, string> = {
      a: `${HOME}/w/app`,
      b: `${HOME}/w/app/sub`,
      e: `${HOME}/w/sk-aaaaaaaaaaaaaaaa/app`,
      f: `${HOME}/w/sk-bbbbbbbbbbbbbbbb/app`
    };
    const srcOf = (rows: SessionListRow[], matches?: string[]): SessionSource => ({
      listSessions: async (q) => ({
        agents: [{ id: "claude-code", displayName: "Claude", count: rows.length }],
        rows: rows.filter((r) => q.cwd === undefined || withinDirectory(cwds[r.traceId], q.cwd, [HOME], "linux")),
        complete: true,
        content: { status: "disabled" },
        pricesVersion: "p1",
        pending: 0,
        revision: 1,
        matches: q.query === undefined ? undefined : (matches ?? [])
      })
    });
    const failErr = { reason: "r".repeat(350), file: `${HOME}/${"f".repeat(350)}`, line: 7 };
    const rows: SessionListRow[] = [
      ready("a", { cwd: "~/w/app", project: "app", compactions: 1, lastActiveAt: T0 + DAY }),
      ready("b", { cwd: "~/w/app/sub", project: "sub", failedTools: 2 }),
      { ...base("c"), state: "pending", project: "apple" },
      { ...base("d", T0 - DAY), state: "failed", error: failErr }
    ];
    const ids = async (f: Parameters<typeof listSessionPage>[1], r = rows) =>
      (await listSessionPage(srcOf(r), f, kit)).sessions.map((s) => s.traceId);
    expect(await ids({ cwd: `${HOME}/w/app/` })).toEqual(["a", "b"]);
    expect(await ids({ project: "APP" })).toEqual(["a", "c"]);
    expect(await ids({ since: "2026-11-02" })).toEqual(["a"]);
    expect(await ids({ until: "2026-10-31T23:59:59Z" })).toEqual(["d"]);
    const col = [ready("e", { cwd: "~/w/[redacted]/app" }), ready("f", { cwd: "~/w/[redacted]/app" })];
    expect(await ids({ cwd: cwds.e }, col)).toEqual(["e"]);
    expect(await ids({ cwd: cwds.f }, col)).toEqual(["f"]);

    const cmp = await listSessionPage(srcOf(rows), { hasCompaction: true }, kit, 0);
    expect(cmp.sessions.map((s) => s.traceId)).toEqual(["a"]);
    expect(cmp.unsummarized).toBe(1);
    let done = false;
    const waitSrc: SessionSource = {
      listSessions: async (q, r) => {
        if (q.first) {
          done = true;
        }
        const row: SessionListRow = done ? ready("p", { compactions: 2 }) : { ...base("p"), state: "pending" };
        return srcOf([row]).listSessions(q, r);
      }
    };
    expect((await listSessionPage(waitSrc, { hasCompaction: true }, kit, 1000)).sessions[0]!.traceId).toBe("p");

    const found = await listSessionPage(srcOf(rows, ["d"]), { query: "x" }, kit);
    expect(found.sessions[0]).toMatchObject({ summary: "failed", error: { reason: "r".repeat(300) } });
    expect(found.sessions[0]!.truncated).toEqual([
      ["error", "reason"],
      ["error", "file"]
    ]);
    const clip = ready("a", {
      title: `${"x".repeat(70)} ${HOME}/project fix it`.slice(0, 80),
      firstPrompt: `${"x".repeat(289)} ${HOME}/p`
    });
    const red = await listSessionPage(srcOf([clip]), {}, kit);
    expect(red.sessions[0]).toMatchObject({ title: `${"x".repeat(70)} ~`, firstPrompt: `${"x".repeat(289)} ~/p` });
    expect(JSON.stringify(red)).not.toContain(HOME.slice(0, 9));
  });

  it("covers truncation, duplicate-id edges, diff bounds, event/surface caps, and cost pricing", () => {
    expectTypeOf<RequestItem["granularity"]>().toEqualTypeOf<"turn" | "session" | undefined>();
    expectTypeOf<RequestItem["truncated"]>().toEqualTypeOf<CutPath[] | undefined>();
    expectTypeOf<TurnItem["truncated"]>().toEqualTypeOf<CutPath[] | undefined>();
    expectTypeOf<SessionSummaryResult["truncated"]>().toEqualTypeOf<CutPath[] | undefined>();

    const r0 = { model: "m".repeat(150), usage: { inputTokens: 500, outputTokens: 25 }, granularity: "turn" as const };
    const agents = [
      { id: "main" },
      { id: "sub lane!", parentId: "p".repeat(40_001) },
      { id: "lost", parentId: "main", unavailable: true },
      { id: "shaped", parentId: "@l7" }
    ];
    const trace = traceOf(
      [
        snap("s1", 0, "v1", ["Read", "Bash"]),
        userEv("u1", 1, "Run tests", { shadowedBy: "cmp1" }),
        reqEv("bad req id!", 2, r0, { requestId: "req-1" }),
        ev("compaction", "cmp1", 3, { trigger: "auto", preTokens: 500, postTokens: 120 }),
        snap("s2", 4, "v2", ["Read", "Write"]),
        ev("unknown", "unk1", 5, { type: "custom" }, { agentId: "sub lane!" }),
        reqEv("r2", 6, { model: "m", usage: { inputTokens: 320 }, granularity: "request" })
      ],
      {
        agentVersion: "v".repeat(160),
        session: { id: "s", title: "t".repeat(250) },
        capabilities: ["requests", "usage", "compaction", "systemPrompt", "toolSchemas"],
        agents
      }
    );
    const ids = openIds(trace);
    const sum = sessionSummary(trace, "t1", ids, plain);
    expect(sum.lanes[3]!.parentId).toBe("@l?");
    expect(sum.lanes[2]!.unavailable).toBe(true);
    expect(sum.truncated).toEqual([["lanes", 1, "parentId"], ["agentVersion"], ["title"]]);
    const reqs = listRequests(trace, "t1", ids, {}, plain).requests;
    expect(reqs[0]).toMatchObject({ granularity: "turn", model: "m".repeat(128) });
    expect(reqs[1]).not.toHaveProperty("granularity");
    expect(() => listRequests(trace, "t1", ids, { lane: "nope" }, plain)).toThrow("no lane nope in t1");

    const le = (q: Parameters<typeof listEvents>[3], t = trace, ti = ids) => listEvents(t, "t1", ti, q, plain);
    expect(le({ lane: "@l1" }).events.map((e) => e.id)).toEqual(["unk1"]);
    expect(() => le({ request: "u1" })).toThrow("event u1 is not a request");
    const dup = traceOf([
      reqEv("dup", 0, {}, { requestId: "ra" }),
      reqEv("dup", 1, {}, { requestId: "rb" }),
      asstEv("a2", 2, "B", { requestId: "rb" }),
      reqEv("sh", 3),
      asstEv("sh", 4, "x")
    ]);
    expect(le({ request: "dup" }, dup, openIds(dup)).events.map((e) => e.seq)).toEqual([1, 2]);
    expect(() => le({ request: "sh" }, dup, openIds(dup))).toThrow("not a request");

    const diff = (t: Trace, a: string, b: string, ba: { before: string; after: string }, tIds = ids, red = plain) =>
      diffContextResult("t1", diffContext(t, a, b), tIds, red, ba);
    const fwd = diff(trace, "bad req id!", "r2", { before: "@e2", after: "r2" });
    expect(diff(trace, "r2", "bad req id!", { before: "r2", after: "@e2" })).toEqual(fwd);
    expect(fwd).toMatchObject({ compactionIds: ["cmp1"], inputTokens: { before: 500, after: 320, delta: -180 } });
    expect(fwd.tools).toMatchObject({ change: "changed", added: ["Write"], removed: ["Bash"] });
    expect(() => diff(trace, "bad req id!", "unk1", { before: "@e2", after: "unk1" })).toThrow("different lanes");

    const tTools = Array.from({ length: 120 }, (_, i) =>
      i === 119 ? `${HOME}/new-${"z".repeat(150)}` : `${HOME}/t-${i}`
    );
    const mid = Array.from({ length: 400 }, (_, i) => asstEv(`m-${i}-${"x".repeat(60)}`, i + 2, "ok"));
    const bigDiff = traceOf(
      [
        snap("s0", 0, "", [`${HOME}/old-${"q".repeat(150)}`]),
        reqEv("r0", 1),
        ...mid,
        snap("s1", 402, "", tTools),
        reqEv("r-end", 403)
      ],
      { capabilities: ["requests", "toolSchemas"] }
    );
    const bIds = new TraceIds(bigDiff, (id) => kit.text(id) === id);
    const bOut = diff(bigDiff, "r0", "r-end", { before: "r0", after: "r-end" }, bIds, kit);
    expect(JSON.stringify(bOut)).not.toContain(HOME);
    expect(jsonChars(bOut)).toBeLessThanOrEqual(RESULT_CHARS);
    expect(bOut.tools.change === "changed" && bOut.tools.added!.at(-1)!.length).toBe(FIELD_CHARS);

    const uEv = (id: string, text: string, seq = 0): EventDetail => ({
      ...userEv(id, seq, text),
      originalStatus: "available",
      original: undefined
    });
    const evRes = (d: EventDetail, maxChars = 256, original = true) =>
      eventResult("t", d, "main", { maxChars, original }, plain);
    const many = Array.from({ length: 400 }, () => "z".repeat(300));
    const omitO = evRes({ ...uEv("u1", "ok"), originalStatus: "available", original: { many } }, 20_000, true);
    expect(omitO.event.omitted).toEqual(["original"]);
    expect(jsonChars(omitO)).toBeLessThanOrEqual(RESULT_CHARS);
    expect(
      evRes({ ...uEv("u1", "ok"), kind: "user", payload: { text: "ok", many } }, 2000, false).event.omitted
    ).toEqual(["payload"]);
    const longSrc = { file: "f".repeat(400), offset: 0, length: 1, line: 1 };
    const longRes = evRes(
      { ...uEv("u1", "ok"), parentId: "p".repeat(40_001), requestId: "r".repeat(300), source: longSrc },
      256,
      false
    ).event;
    expect(longRes).toMatchObject({ parentId: "p".repeat(256), requestId: "r".repeat(128) });
    expect(longRes.truncated).toEqual([["source", "file"], ["parentId"], ["requestId"]]);
    const { original: _, ...baseEv } = uEv("u1", "ok") as EventDetail & { original?: unknown };
    const unEv = evRes({ ...baseEv, originalStatus: "unavailable", reason: "w".repeat(400) }).event;
    expect(unEv).toMatchObject({ originalUnavailable: "w".repeat(256), truncated: [["originalUnavailable"]] });
    const proto = evRes({
      ...uEv("u1", "ok"),
      originalStatus: "available",
      original: JSON.parse('{"__proto__":"plain","k":"v"}')
    }).event.original;
    expect(JSON.stringify(proto)).toBe('{"__proto__":"plain","k":"v"}');

    const evs = Array.from({ length: 150 }, (_, i) => uEv(`e${i}`, "", i));
    const eIds = evs.map((e) => e.id);
    const sIds = openIds(traceOf(evs));
    const surf: ReconstructResult = {
      eventId: "e149",
      visibleIds: eIds,
      unavailable: [],
      completeness: "full",
      slots: [{ name: "messages", status: "present", eventIds: eIds }],
      tokens: [],
      removedIds: []
    };
    const sRes = surfaceResult("t", surf, sIds, plain);
    expect(sRes.visibleIds).toHaveLength(100);
    expect(sRes.truncated).toEqual([["slots", 0, "eventIds"], ["visibleIds"]]);
    expect(() =>
      surfaceResult("t", { eventId: "gone", unavailable: ["event"], completeness: "unavailable" }, sIds, plain)
    ).toThrow("no event gone in t");

    const m = "claude-sonnet-4-5-20250929";
    const ct = traceOf(
      [
        userEv("u1", 0, "T0"),
        reqEv("r1", 1, { model: m, usage: { inputTokens: 1000, cacheReadTokens: 400, outputTokens: 200 } }),
        reqEv("r2", 2, { model: "unlisted-xyz", usage: { inputTokens: 500, outputTokens: 100 } }, { agentId: "sub" }),
        userEv("u2", 3, "T1"),
        reqEv("r3", 4, { model: "unlisted-xyz", usage: { inputTokens: 0, outputTokens: 0 } }),
        reqEv("r4", 5, { model: m, usage: { inputTokens: 100 } }),
        reqEv("r5", 6, { usage: { inputTokens: 100, outputTokens: 10 } }),
        reqEv("r6", 7, {})
      ],
      { capabilities: ["requests", "usage", "subagents"], agents: [{ id: "main" }, { id: "sub", parentId: "main" }] }
    );
    const cIds = openIds(ct);
    const cost = sessionCost(ct, "t1", cIds, {}, plain);
    const unpricedByReason = { "no-usage": 1, "incomplete-usage": 1, "no-model": 1, "no-price": 1 };
    expect(cost.pricesVersion).toBe(snapshotPricing().version);
    expect(cost.total).toMatchObject({ requests: 6, priced: 2, unpricedRequests: 4, unpricedByReason });
    expect(cost.total.cacheHitRate).toBeCloseTo(0.4);
    expect(cost.lanes[1]!.costUsd).toBeUndefined();
    const byReq = sessionCost(ct, "t1", cIds, { groupBy: "request", lane: "main", turn: 1 }, plain);
    expect("requests" in byReq && byReq.requests[0]).toMatchObject({ id: "r3", status: "priced", costUsd: 0 });
    expect(() => sessionCost(ct, "t1", cIds, { lane: "nope" }, plain)).toThrow("no lane nope in t1");
    const turnEvs = Array.from({ length: 180 }, (_, i) => [
      userEv(`u-${i}`, i * 2, `P${i} ${"p".repeat(280)}`),
      reqEv(`r-${i}`, i * 2 + 1)
    ]).flat();
    const manyTurns = traceOf(turnEvs);
    const mt = sessionCost(manyTurns, "tmt", openIds(manyTurns), { groupBy: "turn", limit: 200 }, plain);
    expect("turns" in mt && mt.nextOffset === mt.turns.length && mt.nextOffset! < 180).toBe(true);
    expect(jsonChars(mt)).toBeLessThanOrEqual(RESULT_CHARS);
  });

  it("scopes tool_result names by lane in listEvents and omits non-positive optional session bounds", async () => {
    const trace = traceOf(
      [
        ev("tool_call", "c1", 0, { callId: "shared", name: "MainTool" }, { agentId: "main" }),
        ev("tool_call", "c2", 1, { callId: "shared", name: "SubTool" }, { agentId: "sub" }),
        ev("tool_result", "r1", 2, { callId: "shared", output: "ok" }, { agentId: "main" }),
        ev("tool_result", "r2", 3, { callId: "shared", output: "ok" }, { agentId: "sub" })
      ],
      {
        agents: [{ id: "main" }, { id: "sub", parentId: "main" }],
        session: { id: "s1", startedAt: 0, endedAt: Number.NaN }
      }
    );
    const ids = openIds(trace);
    const listed = listEvents(trace, "t1", ids, { kind: "tool_result" }, plain);
    expect(listed.events.map((e) => ("name" in e ? e.name : undefined))).toEqual(["MainTool", "SubTool"]);

    const summary = sessionSummary(trace, "t1", ids, plain);
    expect(summary.startedAt).toBeUndefined();
    expect(summary.endedAt).toBeUndefined();

    const ts = Date.UTC(2026, 10, 5);
    const src: SessionSource = {
      listSessions: async () => ({
        agents: [{ id: "claude-code", displayName: "Claude", count: 1 }],
        rows: [
          {
            traceId: "tr1",
            agent: "claude-code",
            state: "ready",
            startedAt: 0,
            lastActiveAt: ts,
            sizeBytes: 10
          }
        ],
        complete: true,
        content: { status: "disabled" },
        pricesVersion: "p1",
        pending: 0,
        revision: 1
      })
    };
    const page = await listSessionPage(src, { until: "2026-11-04T00:00:00Z" }, plain);
    expect(page.sessions).toHaveLength(0);
    const all = await listSessionPage(src, {}, plain);
    expect(all.sessions[0]?.startedAt).toBeUndefined();

    // E7: same-lane sequential callId reuse keeps each tool_result paired with its own call name.
    const reused = traceOf([
      ev("tool_call", "tc1", 0, { callId: "x", name: "read" }),
      ev("tool_result", "tr1", 1, { callId: "x", output: "err", isError: true }),
      ev("tool_call", "tc2", 2, { callId: "x", name: "write" }),
      ev("tool_result", "tr2", 3, { callId: "x", output: "ok" })
    ]);
    const resNames = listEvents(reused, "t1", openIds(reused), { kind: "tool_result" }, plain).events.map(
      (e) => "name" in e && e.name
    );
    expect(resNames).toEqual(["read", "write"]);
    const overlap = traceOf([
      ev("tool_call", "tc1", 0, { callId: "x", name: "read" }),
      ev("tool_call", "tc2", 1, { callId: "x", name: "write" }),
      ev("tool_result", "tr1", 2, { callId: "x", output: "err", isError: true }),
      ev("tool_result", "tr2", 3, { callId: "x", output: "ok" })
    ]);
    const overlapNames = listEvents(overlap, "t1", openIds(overlap), { kind: "tool_result" }, plain).events.map((e) =>
      "name" in e ? e.name : undefined
    );
    expect(overlapNames).toEqual([undefined, undefined]);
  });
});
