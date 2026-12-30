import type { Trace, TraceEvent } from "@rivus/estela-kernel";
import { createRoot, createSignal } from "solid-js";
import { describe, expect, it } from "vite-plus/test";
import * as lm from "../src/workspace/model/ledger-model.ts";
import * as lv from "../src/workspace/model/ledger-view.ts";
import type { LoadedSession } from "../src/workspace/model/load-session.ts";
import * as tm from "../src/workspace/model/timeline-model.ts";
import {
  compareChoices,
  compareTarget,
  createWorkspaceState,
  type WorkspaceState
} from "../src/workspace/model/workspace-state.ts";
import * as f from "./support/fixtures.ts";

const sess = (trace = f.sample()): LoadedSession => ({ traceId: "t", trace, summary: {}, event: f.noEv });
function withState(run: (s: WorkspaceState, set: (next: LoadedSession) => void) => void): void {
  createRoot((d) => {
    const [cur, set] = createSignal(sess());
    try {
      run(createWorkspaceState(cur), set);
    } finally {
      d();
    }
  });
}
const flat = (m: lm.LedgerModel, p?: Partial<lv.LedgerView>, lanes = false) =>
  (lanes ? lv.flattenLanes : lv.flattenLedger)(m, f.view(p))
    .map((r) => r.key)
    .join(",");
const modelOf = (events: TraceEvent[]) => lm.buildLedgerModel({ ...f.sample(), events });
const tc = (id: string, callId: string, name: string, agentId?: string) =>
  f.event({ id, kind: "tool_call", agentId, payload: { callId, name } });
const tr = (id: string, callId: string, isError = false, agentId?: string) =>
  f.event({ id, kind: "tool_result", agentId, payload: { callId, isError } });

describe("workspace model", () => {
  it(
    "builds ledger model, resolves duplicate/shared ids, and flattens turns/lanes incl. 150k rows",
    { timeout: 30_000 },
    () => {
      const m = lm.buildLedgerModel(f.sample());
      const kinds = m.turns[0]!.entries.map((e) => (e.type === "event" ? `${e.kind}:${e.eventId}` : e.type)).join(",");
      expect(kinds).toBe("user:p1,request:r1,tool:c1,hooks,subagent,compaction");
      const [tool, sub] = [m.turns[0]!.entries[2]!, m.turns[0]!.entries[4]!];
      expect([tool.type === "event" && tool.resultId, sub.type === "subagent" && sub.resultId]).toEqual([
        "o1",
        "spawn-out"
      ]);
      expect([m.ordinals.get("p1"), m.ordinals.get("spawn"), m.ordinals.has("o1")]).toEqual([1, 4, false]);
      expect(m.locate.get("o1")).toEqual({ turnId: "t0", entryId: "e:c1", parents: [] });
      expect(m.locate.get("s2")).toEqual({ turnId: "t0", entryId: "e:s2", parents: ["s:t0:sub"] });
      expect(m.locate.get("h2")).toEqual({ turnId: "t0", entryId: "e:h2", parents: ["h:h1"] });

      const sm = modelOf([
        tr("early", "c"),
        tc("a", "c", "Run"),
        tc("b", "c", "Read", "sub"),
        tr("so", "c", true, "sub"),
        tr("mo", "c")
      ]);
      expect(sm.locate.get("early")?.entryId).toBe("e:early");
      expect([sm.locate.get("mo")?.entryId, flat(sm, { filter: "failures" })]).toEqual(["e:a", "t0,s:t0:sub,e:b"]);
      const dm = modelOf([
        tc("b", "b", "Read", "sub"),
        tr("out", "b", false, "sub"),
        tc("a", "a", "Run"),
        tr("out", "a", true)
      ]);
      expect([dm.locate.get("out")?.entryId, "resultId" in dm.entries.get("e:b")!]).toEqual(["e:a", false]);
      const rm = modelOf([
        tc("same", "c", "Read"),
        tr("out", "c", true),
        f.event({ id: "same", kind: "assistant", payload: { text: "ok" } })
      ]);
      expect([flat(rm), flat(rm, { filter: "failures" })]).toEqual(["t0,e:out,e:same", "t0,e:out"]);

      const open = lv.flattenLedger(m, f.view());
      expect(open.map((r) => r.size).join(",")).toBe("40,36,36,36,30,36,44,40,36,36");
      expect(flat(m, { collapsed: new Set(["t0"]) })).toBe("t0,t1,e:p2,e:r2");
      const exp = lv.flattenLedger(m, f.view({ expanded: new Set(["s:t0:sub", "h:h1"]) }));
      expect(exp.find((r) => r.key === "e:h2")).toMatchObject({ type: "entry", depth: 1 });
      expect(exp.find((r) => r.key === "e:s1")).toMatchObject({ type: "entry", lane: true });
      expect(flat(m, { filter: "failures" })).toBe("t0,e:c1");
      expect(flat(m, { filter: "requests" })).toBe("t0,e:r1,s:t0:sub,e:s1,t1,e:r2");
      expect(flat(m, { range: { from: 11_000, to: 12_000 } })).toBe("t1,e:p2,e:r2");

      const laneRows = lv.flattenLanes(m, f.view());
      expect(laneRows.filter((r) => r.type === "lane").map((l) => `${l.laneId}:${l.requests}`)).toEqual([
        "main:2",
        "sub:1"
      ]);
      expect(flat(m, { collapsed: new Set(["l:main"]) }, true)).toBe("l:main,l:sub,e:s1,e:s2");
      expect(flat(m, { filter: "requests" }, true)).toBe("l:main,e:r1,e:r2,l:sub,e:s1");
      expect(flat(m, { range: { from: 0, to: 2000 } }, true)).toBe("l:main,e:p1,e:r1,e:c1");
      expect([lv.moveSelection(0, -1, 1), lv.moveSelection(5, -1, -1), lv.moveSelection(5, 4, 1)]).toEqual([-1, 4, 4]);

      const colL = lv.flattenLanes(m, f.view({ collapsed: new Set(["l:main"]) }));
      const reqs = lv.flattenLedger(m, f.view({ filter: "requests" }));
      expect([lv.anchorIndex(colL, m, "e:p1"), lv.anchorIndex(colL, m, "e:s1")]).toEqual([0, 2]);
      expect([reqs[lv.anchorIndex(reqs, m, "e:p2")]!.key, lv.anchorIndex(reqs, m, undefined)]).toEqual(["t1", -1]);
      expect([lv.countEvents(f.sample()), lv.countEvents(f.sample(), { from: 0, to: 2000 })]).toEqual([13, 3]);

      const fs = f.sample();
      fs.events = fs.events.filter((i) => i.id !== "s1");
      const spOut = fs.events.find((i) => i.id === "spawn-out")!;
      if (spOut.kind === "tool_result") {
        spOut.payload.isError = true;
      }
      const fsm = lm.buildLedgerModel(fs);
      expect(flat(fsm, { filter: "failures" }, true)).toContain("e:spawn");
      expect(flat(fsm, { filter: "failures" })).toContain("s:t0:sub");

      const extra = f.sample();
      extra.events.push(tr("orphan", "none", true), tr("again", "x1", true));
      expect(flat(lm.buildLedgerModel(extra), { filter: "failures" })).toBe("t0,e:c1,t1,e:orphan,e:again");

      const count = 150_000;
      const evs = Array.from({ length: count }, (_, i) =>
        f.event({ id: `n-${i}`, kind: i === 0 ? "user" : "assistant", payload: { text: "m" } })
      );
      const bm = lm.buildLedgerModel({ ...f.sample(), agents: [{ id: "main" }], events: evs });
      expect([lv.flattenLedger(bm, f.view()).length, lv.flattenLanes(bm, f.view()).length]).toEqual([
        count + 1,
        count + 1
      ]);
    }
  );

  it("handles compareChoices, setLayout, search reveal/paired/orphan, and @e alias remapping", () => {
    const t3 = f.sample();
    t3.events.push(f.event({ id: "r3", kind: "request", payload: { usage: { inputTokens: 30 } } }));
    const m3 = lm.buildLedgerModel(t3);
    const [c3, c1] = [compareChoices(m3, "r3"), compareChoices(m3, "r1")];
    expect([c3.options.map((o) => o.id), c3.previous, c3.beforeCompaction]).toEqual([["r1", "r2"], "r2", "r1"]);
    expect([c1.previous, compareChoices(m3, "s1").options.length, compareTarget(c3, "s1")]).toEqual([
      undefined,
      0,
      "r2"
    ]);
    expect(compareTarget(c1, undefined)).toBe("r2");

    withState((s, set) => {
      s.setFilter("requests");
      s.select({ kind: "subagent", turnId: "t0", laneId: "sub" });
      s.setLayout("lanes");
      expect(s.selectedKey()).toBe("l:sub");
      s.setLayout("turns");
      expect(s.selectedKey()).toBe("s:t0:sub");
      s.setFilter("all");
      s.setLayout("lanes");
      expect(s.selectedKey()).toBe("e:spawn");
      s.select({ kind: "lane", laneId: "main" });
      s.setLayout("turns");
      expect(s.selectedKey()).toBeUndefined();

      s.toggleTurn("t0");
      s.setFilter("tools");
      s.setRange({ from: 10_000, to: 12_000 });
      s.search.setQuery("found");
      s.search.jump(1);
      expect([s.selectedKey(), s.collapsed().has("t0"), s.expanded().has("s:t0:sub")]).toEqual(["e:s2", false, true]);
      expect(s.filter()).toBe("all");

      const paired = [
        f.event({ id: "call", kind: "tool_call", payload: { name: "Log", callId: "c", args: "log" } }),
        f.event({ id: "out", kind: "tool_result", payload: { callId: "c", output: "Log 1" } }),
        f.event({ id: "orphan", kind: "tool_result", payload: { callId: "d", output: "Log 2" } })
      ];
      set(sess({ ...f.sample(), events: paired }));
      s.search.setQuery("LOG");
      const jump = (d: 1 | -1) => (s.search.jump(d), `${s.search.index()}:${s.selectedKey()}:${s.tab()}`);
      expect([jump(1), jump(1), jump(1), jump(-1)]).toEqual([
        "0:e:call:input",
        "1:e:call:output",
        "2:e:orphan:output",
        "1:e:call:output"
      ]);
    });

    const alias = (id: string, seq: number, ts: number, offset: number, text: string) =>
      f.event({
        id,
        seq,
        ts,
        kind: "user",
        payload: { text },
        source: { file: "0", offset, length: 20, line: seq + 1 }
      });
    const v1: Trace = { ...f.baseTrace, events: [alias("@e0", 0, 1000, 0, "orig")] };
    const shifted: Trace = { ...v1, events: [alias("@e0", 0, 500, 100, "ins"), alias("@e1", 1, 1000, 0, "orig")] };
    const rw: Trace = { ...v1, events: [shifted.events[0]!, alias("@e1", 1, 1000, 0, "other orig")] };
    createRoot((d) => {
      try {
        const [cur, set] = createSignal<LoadedSession>({ ...sess(v1), resetGen: 1 });
        const s = createWorkspaceState(cur);
        s.search.setQuery("orig");
        s.search.jump(1);
        expect(s.selectedKey()).toBe("e:@e0");
        set({ ...sess(shifted), resetGen: 2 });
        expect([s.selectedKey(), s.search.current()?.event.id]).toEqual(["e:@e1", "@e1"]);
        set({ ...sess(rw), resetGen: 3 });
        expect([s.selectedKey(), s.search.current()]).toEqual([undefined, undefined]);
      } finally {
        d();
      }
    });
  });

  it("computes timeline scales, brush ranges, bucketed bars, and compaction label layout", () => {
    const M = 60_000;
    const sc = tm.makeScale(0, 72 * M, 148, 1404);
    expect([tm.xOf(sc, 36 * M), tm.tsOf(sc, 776), tm.tsOf(sc, 0), tm.tsOf(sc, 5000)]).toEqual([776, 36 * M, 0, 72 * M]);
    expect([tm.makeScale(5, 5, 0, 100).end, tm.niceStep(72 * M, 12), tm.axisTicks(sc, 12).length]).toEqual([
      1005,
      6 * M,
      13
    ]);
    expect([tm.tokenGrid(118_400), tm.tokenGrid(0)]).toEqual([[50_000, 100_000], []]);

    const r = { from: 30 * M, to: 46 * M };
    expect(tm.normalizeRange(50, 10, 0, 40)).toEqual({ from: 10, to: 40 });
    expect([tm.isFullRange(undefined, sc), tm.isFullRange({ from: M, to: 72 * M }, sc)]).toEqual([true, false]);
    expect(tm.stepEdge(r, "from", 1, false, sc).from).toBe(30 * M + 72 * M * 0.01);
    expect(tm.stepEdge({ from: 45 * M, to: 46 * M }, "from", 1, true, sc)).toEqual({ from: 46 * M, to: 46 * M });
    expect([tm.edgeTo(r, "from", "start", sc).from, tm.edgeTo(r, "to", "end", sc).to]).toEqual([0, 72 * M]);

    const ins = [
      { ts: 0, id: "a" },
      { ts: 1000, tokens: 7, id: "b" },
      { ts: 36 * M, id: "c" }
    ];
    const bars = tm.bucketBars(ins, sc, 3);
    expect(bars).toEqual([
      { x: 148, tokens: 7, id: "b", count: 2 },
      { x: 776, id: "c", count: 1 }
    ]);
    expect([tm.barHolding(bars, ins, "a", sc, 3), tm.barHolding(bars, ins, "x", sc, 3)]).toEqual([bars[0], undefined]);
    expect(
      tm.bucketBars(
        [
          { ts: 2000, id: "a" },
          { ts: 0, tokens: 9, id: "b" }
        ],
        sc,
        3
      )
    ).toHaveLength(1);

    expect([tm.placeLabel(100, 50, 1000).flipped, tm.placeLabel(980, 50, 1000).flipped]).toEqual([false, true]);
    const s1 = tm.layoutLabels(
      [
        { x: 100, width: 80 },
        { x: 150, width: 80 },
        { x: 400, width: 80 }
      ],
      1000
    );
    expect(s1.map((s) => s.kind)).toEqual(["boxed", "clustered", "boxed"]);
    expect(
      tm.layoutLabels(
        [
          { x: 850, width: 100 },
          { x: 990, width: 100 }
        ],
        1000
      )[1]?.kind
    ).toBe("clustered");
    expect(
      tm.layoutLabels(
        [
          { x: 600, width: 100 },
          { x: 990, width: 100 }
        ],
        1000
      )[1]?.kind
    ).toBe("boxed");
    expect(
      tm.layoutLabels(
        [
          { x: 880, width: 10 },
          { x: 990, width: 150 }
        ],
        1000
      )[1]?.kind
    ).toBe("clustered");
    const tgt = tm.ruleTarget(500);
    expect(tgt.y + tgt.height).toBeLessThanOrEqual(tm.LABEL_ROW.y + tm.LABEL_ROW.height);
    expect([tm.rovingIndex(0, "ArrowRight", 3), tm.rovingIndex(2, "Home", 3), tm.rovingIndex(1, "Tab", 3)]).toEqual([
      1,
      0,
      undefined
    ]);

    // E10: hit-testing selects the bucketed high-token representative instead of lane.bars[0].
    expect(tm.hitTestBar(bars, 148, true)).toBe("b");
    expect(tm.hitTestBar(bars, 776, true)).toBe("c");
    expect(tm.hitTestBar(bars, 500, true)).toBeUndefined();

    // E2: untimed traces (all ts <= 0 or all sentinel ts === 1) mark timed=false and space by order.
    const untimedEvs = [
      f.event({ id: "u0", seq: 0, ts: 0, kind: "user", payload: { text: "a" } }),
      f.event({ id: "u1", seq: 1, ts: 0, kind: "request", payload: { usage: { inputTokens: 10 } } }),
      f.event({ id: "u2", seq: 2, ts: 0, kind: "tool_call", payload: { callId: "c1", name: "Run" } })
    ];
    const untimedTrace: Trace = { ...f.baseTrace, session: { id: "u", startedAt: 0 }, events: untimedEvs };
    const um = lm.buildLedgerModel(untimedTrace);
    const ut = tm.timelineData(untimedTrace, um.lanes, um.byId);
    expect([ut.timed, ut.start, ut.end, ut.main.bars[0]?.ts, ut.main.tools[0]?.ts]).toEqual([false, 0, 2, 1, 2]);

    const sentinelEvs = untimedEvs.map((e) => ({ ...e, ts: 1 }));
    const smTrace: Trace = { ...f.baseTrace, session: { id: "s" }, events: sentinelEvs };
    const smModel = lm.buildLedgerModel(smTrace);
    const st = tm.timelineData(smTrace, smModel.lanes, smModel.byId);
    expect([st.timed, st.start, st.end, st.main.bars[0]?.ts, st.main.tools[0]?.ts]).toEqual([false, 0, 2, 1, 2]);

    // E15: aggregate turn/session requests are excluded when request-granularity bars exist.
    const mixedEvs = [
      f.event({
        id: "req1",
        ts: 1000,
        kind: "request",
        payload: { granularity: "request", usage: { inputTokens: 205_000 } }
      }),
      f.event({
        id: "agg1",
        ts: 2000,
        kind: "request",
        payload: { granularity: "turn", usage: { inputTokens: 25_000_000 } }
      })
    ];
    const mixedTrace: Trace = { ...f.baseTrace, events: mixedEvs };
    const mm = lm.buildLedgerModel(mixedTrace);
    const mt = tm.timelineData(mixedTrace, mm.lanes, mm.byId);
    expect([mt.timed, mt.top, mt.main.bars.map((b) => b.id)]).toEqual([true, 205_000, ["req1"]]);

    const onlyAggEvs = [
      f.event({
        id: "aggOnly",
        ts: 2000,
        kind: "request",
        payload: { granularity: "turn", usage: { inputTokens: 25_000_000 } }
      })
    ];
    const onlyAggTrace: Trace = { ...f.baseTrace, events: onlyAggEvs };
    const am = lm.buildLedgerModel(onlyAggTrace);
    const at = tm.timelineData(onlyAggTrace, am.lanes, am.byId);
    expect([at.top, at.main.bars.map((b) => b.id)]).toEqual([25_000_000, ["aggOnly"]]);

    // Mixed [0, realTs] keeps the timeline timed while dropping unrecorded ts <= 0 bars and markers.
    const partialTimedEvs = [
      f.event({ id: "u0", ts: 0, kind: "user", payload: { text: "early" } }),
      f.event({ id: "r0", ts: 0, kind: "request", payload: { usage: { inputTokens: 100 } } }),
      f.event({ id: "r1", ts: 1_798_546_797_000, kind: "request", payload: { usage: { inputTokens: 200 } } })
    ];
    const ptTrace: Trace = { ...f.baseTrace, session: { id: "s" }, events: partialTimedEvs };
    const ptm = lm.buildLedgerModel(ptTrace);
    const pt = tm.timelineData(ptTrace, ptm.lanes, ptm.byId);
    expect([pt.timed, pt.start, pt.main.bars.map((b) => b.id), pt.main.prompts.map((p) => p.id)]).toEqual([
      true,
      1_798_546_797_000,
      ["r1"],
      []
    ]);
  });
});
