// @vitest-environment happy-dom
import type { EventDetail, ListSessionsQuery, ListSessionsResult, ReportTrace } from "@rivus/estela-core";
import { createRoot } from "solid-js";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type * as z from "zod/mini";
import { parseReportTrace, type reportTraceSchema } from "../src/shell/report.ts";
import { comparisonHash, parseRoute } from "../src/shell/router.ts";
import { createSessionStore } from "../src/shell/session-store.ts";
import { baseTrace, hitOf } from "./support/fixtures.ts";

const list = vi.fn<(method: string, query: ListSessionsQuery) => Promise<ListSessionsResult>>();
const sharedState = async () => ({ on: () => () => {}, value: () => ({ revision: 0, pending: 0 }) });
vi.mock("@/shell/client.ts", () => ({ scopedClient: async () => ({ rpc: { call: list, sharedState } }) }));

describe("shell", () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    vi.useRealTimers();
  });

  it("validates routes and ReportTrace schema", () => {
    const [a, b] = ["a".repeat(24), "1234567890".repeat(2) + "cdef"];
    expect(parseRoute(comparisonHash(a, b))).toEqual({ name: "compare", ids: [a, b] });
    expect(parseRoute(comparisonHash(a, a))).toEqual({ name: "browser", problem: "same" });
    expect(parseRoute(`#/s/${a}`)).toEqual({ name: "workspace", traceId: a });
    const bads = ["", `/${a}`, `/${a}/${b}/x`, `/current/${a}`, `/${a}/%E0`, `/${a}/../log`, `/${a}/${"b".repeat(25)}`];
    for (const s of bads) {
      expect(parseRoute(`#/compare${s}`)).toEqual({ name: "browser", problem: "invalid" });
    }

    const source = { file: "0", offset: 0, length: 1, line: 1 };
    const payload = { callId: "x", name: "Bash", $truncated: [["args"]] };
    const call = { id: "c", seq: 0, ts: 1, kind: "tool_call" as const, payload, source };
    const detail: EventDetail = {
      ...call,
      payload: { callId: "x", name: "Bash" },
      originalStatus: "unavailable",
      reason: "old"
    };
    const view = { fitted: true, maxString: 4096, budgetBytes: 12_000_000, withinBudget: true };
    const trace = { ...baseTrace, capabilities: ["requests" as const], agents: [{ id: "main" }], events: [call], view };
    const summary = { turns: 1, tokensPerSecond: 42.5, contextShape: [1, 2] };
    const report: ReportTrace = { trace, summary, events: [detail], total: 1, truncated: false, locale: "zh-CN" };
    expectTypeOf<ReportTrace>().toExtend<z.input<typeof reportTraceSchema>>();
    expect(parseReportTrace(JSON.stringify(report))).toEqual(report);
    const bad = (fn: (c: Record<string, unknown>) => void) => {
      const c: Record<string, unknown> = structuredClone({ ...report });
      fn(c);
      return JSON.stringify(c);
    };
    const noCall = { ...trace, events: [{ ...call, payload: { name: "Bash" } }] };
    expect(() => parseReportTrace(bad((c) => (c.trace = noCall)))).toThrow("payload.callId");
    expect(() => parseReportTrace(bad((c) => (c.summary = { turns: "1" })))).toThrow("summary.turns");
    expect(() => parseReportTrace(bad((c) => (c.locale = "fr")))).toThrow("locale");
    expect(() => parseReportTrace(bad((c) => delete c.total))).toThrow("total");
    expect(() => parseReportTrace(bad((c) => (c.events = [{ ...detail, reason: 1 }])))).toThrow("events.0.reason");
    expect(() => parseReportTrace("{")).toThrow(SyntaxError);
  });

  it("polls content search hits, ignores stale replies/errors, and cancels on clear/dispose", async () => {
    vi.useFakeTimers();
    const step = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
    const row = { traceId: "a", agent: "fake", state: "ready" as const, sizeBytes: 10, lastActiveAt: 42 };
    const base = { agents: [], pricesVersion: "f", revision: 1, pending: 0 };
    const init: ListSessionsResult = { ...base, complete: true, content: { status: "idle" }, rows: [row] };
    const hit = hitOf("a", { position: 2, offset: 2, length: 3 });
    const res = (hits: (typeof hit)[], pending: boolean, skipped: number) => ({
      status: "results" as const,
      hits,
      pending,
      skipped
    });
    const delta = { ...base, complete: false as const, rows: [], removed: [] };
    const found: ListSessionsResult = { ...delta, matches: ["a"], content: res([hit], false, 1) };
    const pend: ListSessionsResult = { ...delta, matches: [], content: res([], true, 0) };
    list.mockReset().mockResolvedValue(init);
    const store = createRoot((stop) => ((dispose = stop), createSessionStore()));
    await step();
    expect(store.contentEnabled()).toBe(true);
    list.mockClear();

    list.mockResolvedValueOnce(pend).mockResolvedValueOnce(found);
    store.search("reply");
    await step();
    expect(store.searching()).toBe(true);
    await step(1000);
    expect(list).toHaveBeenLastCalledWith("list-sessions", { query: "reply", since: 1 });
    expect([list.mock.calls.length, store.hits().get("a"), store.searching(), store.skipped()]).toEqual([
      2,
      hit,
      false,
      1
    ]);
    store.search("  ");
    expect([store.matches(), store.hits().size, store.skipped()]).toEqual([undefined, 0, 0]);

    list.mockClear();
    const [old, fail] = [Promise.withResolvers<ListSessionsResult>(), Promise.withResolvers<ListSessionsResult>()];
    list.mockReturnValueOnce(old.promise).mockReturnValueOnce(fail.promise).mockResolvedValue(pend);
    store.search("first");
    await step();
    store.search("second");
    await step();
    store.search("third", 100);
    old.resolve(found);
    fail.reject(new Error("stale"));
    await step(10);
    expect([store.hits().size, store.error()]).toEqual([0, undefined]);
    await step(100);
    store.search("");
    await step(1000);
    expect(list).toHaveBeenCalledTimes(3);
    store.search("fourth");
    await step();
    dispose!();
    await step(1000);
    expect(list).toHaveBeenCalledTimes(4);
  });
});
