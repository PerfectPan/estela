import { createPricing } from "@rivus/agent-kit/cost";
import { describe, expect, it } from "vite-plus/test";
import type { EventOf, Trace, TraceEvent } from "../schema/index.ts";
import {
  costOfEvents,
  priceRequest,
  priceRequestUsage,
  priceTrace,
  sumCosts,
  type TracePricing
} from "./price-trace.ts";
import { snapshotPricing } from "./snapshot-pricing.ts";

const SRC = { file: "f", offset: 0, length: 1, line: 1 };
const T: Omit<Trace, "events"> = {
  schema: "estela",
  agent: "a",
  session: { id: "s" },
  capabilities: ["requests", "usage"],
  agents: [{ id: "main" }, { id: "sub", parentId: "main" }],
  skipped: []
};
const pricing: TracePricing = {
  version: "test-1",
  pricing: createPricing({
    a: { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 2, cacheWrite1h: 4 },
    long: {
      input: 1,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2,
      longContext: { thresholdTokens: 1000, input: 2, output: 20, cacheRead: 0.2 }
    }
  })
};
const u = (inputTokens?: number, outputTokens?: number, extra?: Record<string, number>) => ({
  inputTokens,
  outputTokens,
  ...extra
});
const req = (id: string, payload: EventOf<"request">["payload"], agentId?: string): EventOf<"request"> => ({
  id,
  seq: 0,
  ts: 1,
  kind: "request",
  payload,
  source: SRC,
  ...(agentId ? { agentId } : {})
});
const mk = (events: TraceEvent[]): Trace => ({ ...T, events: events.map((e, seq) => ({ ...e, seq })) });
const price = (p: EventOf<"request">["payload"]) => {
  const e = req("r", p);
  return priceRequest(mk([e]), e, pricing.pricing);
};
const near = (n: number, p = 10) => expect.closeTo(n, p);

describe("priceRequest, priceTrace, priceRequestUsage, and snapshotPricing", () => {
  it("prices cache classes, 1h writes, long-context tiers, multipliers, zero tokens, split aggregates, and unpriced reasons", () => {
    const byM = { a: { usage: u(1e6, 0), modelCalls: 2 }, long: { usage: u(2000, 0), modelCalls: 1 } };
    const split = { granularity: "turn" as const, modelCalls: 3, usageByModel: byM };
    const cases: [EventOf<"request">["payload"], Record<string, unknown>][] = [
      [
        { model: "a", usage: u(1e6, 1e5, { cacheReadTokens: 6e5, cacheWriteTokens: 3e5 }) },
        {
          kind: "priced",
          usd: near(1.76),
          shares: { input: near(0.1), cacheRead: near(0.06), cacheWrite: near(0.6), output: near(1) }
        }
      ],
      [
        { model: "a", usage: u(1e6, 0, { cacheWriteTokens: 1e6, cacheWrite1hTokens: 5e5 }) },
        { kind: "priced", usd: near(3), shares: { cacheWrite: near(3) } }
      ],
      [
        { model: "long", usage: u(2000, 100, { cacheReadTokens: 1000 }) },
        {
          kind: "priced",
          usd: near(4.2e-3, 12),
          shares: { input: near(2e-3, 12), cacheRead: near(2e-4, 12), output: near(2e-3, 12) }
        }
      ],
      [
        { model: "a", usage: u(1e6, 1e5, { cacheReadTokens: 6e5 }), pricingMultiplier: 2 },
        { kind: "priced", usd: near(2.92), shares: { cacheRead: near(0.12) } }
      ],
      [split, { kind: "priced", usd: near(1.004), tokens: { inputTokens: 1_002_000 } }],
      [
        { ...split, usageByModel: { ...byM, x: { usage: u(1, 1) } } },
        { kind: "unpriced", reason: "no-price", models: ["x"] }
      ],
      [{ model: "a" }, { kind: "unpriced", reason: "no-usage" }],
      [{ model: "a", usage: { outputTokens: 5 } }, { reason: "incomplete-usage" }],
      [{ usage: u(1, 5) }, { reason: "no-model" }],
      [
        { model: "<synthetic>", usage: u(0, 0) },
        { kind: "priced", usd: 0 }
      ]
    ];
    for (const [payload, expected] of cases) {
      expect(price(payload)).toMatchObject(expected);
    }
    const unk = price({ model: "gpt-unk", usage: u(10, 5) });
    expect(unk).toMatchObject({ kind: "unpriced", reason: "no-price", models: ["gpt-unk"] });
    expect("usd" in unk).toBe(false);
  });

  it("totals lanes, cache hit rate, subsets, duplicate ids, summary parity, and snapshot pricing", () => {
    const evs = [
      req("r1", { model: "a", usage: u(1000, 10, { cacheReadTokens: 800 }) }),
      req("r2", { model: "gpt-unk", usage: u(1000, 10, { cacheReadTokens: 0 }) }),
      req("r3", { model: "a" }),
      req("r4", { model: "a", usage: u(2000, 20) }, "sub")
    ];
    const cost = priceTrace(mk(evs), pricing);
    expect(cost.version).toBe("test-1");
    expect(cost.total).toMatchObject({
      status: "priced",
      requests: 4,
      priced: 2,
      usd: near(2580 / 1e6, 12),
      cacheHitRate: near(0.4),
      unpricedModels: ["gpt-unk"],
      unpriced: { "no-usage": 1, "incomplete-usage": 0, "no-model": 0, "no-price": 1 }
    });
    expect(cost.lanes.get("main")).toMatchObject({ requests: 3, priced: 1 });
    const sub = cost.lanes.get("sub");
    expect(sub).toMatchObject({ status: "priced", requests: 1, priced: 1, usd: near(2200 / 1e6, 12) });
    expect(sub?.cacheHitRate).toBeUndefined();
    expect(costOfEvents(cost, ["r2", "r3", "x"])).toMatchObject({ status: "none", requests: 2, priced: 0 });
    expect(sumCosts([])).toMatchObject({ status: "none", requests: 0, priced: 0 });

    const dup = priceTrace(mk([req("dup", { model: "a", usage: u(0, 0) }), req("dup", {}, "sub")]), pricing);
    expect(dup.byOrder).toMatchObject([
      { laneId: "main", kind: "priced", usd: 0 },
      { laneId: "sub", kind: "unpriced", reason: "no-usage" }
    ]);
    expect(dup.total).toMatchObject({ requests: 2, priced: 1, usd: 0, unpriced: { "no-usage": 1 } });
    expect([dup.lanes.get("main")?.priced, dup.lanes.get("sub")?.priced]).toEqual([1, 0]);

    const payloads: EventOf<"request">["payload"][] = [
      { model: "a", usage: u(100, 10) },
      { model: "long", usage: u(2000, 10) },
      { model: "a", usage: u(100, 10), pricingMultiplier: 2 },
      { model: "a", granularity: "turn", modelCalls: 2, usageByModel: { long: { usage: u(3000, 5), modelCalls: 2 } } },
      { model: "unk", usage: u(1, 1) },
      { usage: { inputTokens: 1 } }
    ];
    const fromTrace = priceTrace(mk(payloads.map((p, i) => req(`r${i}`, p))), pricing).total;
    expect([priceRequestUsage(payloads, pricing.pricing), fromTrace.requests, fromTrace.priced]).toEqual([
      fromTrace,
      6,
      4
    ]);

    const snap = snapshotPricing();
    expect(snap.version).toMatch(/^\d{4}-\d{2}-\d{2}\+[0-9a-f]{40}\+[0-9a-f]{12}$/);
    expect([
      snap.pricing.priceOf("claude-sonnet-4-5-20250929") !== undefined,
      snap.pricing.priceOf("claude-test")
    ]).toEqual([true, undefined]);
  });

  it("returns exact zero cache shares when cache tokens are zero despite floating-point rates", () => {
    const tricky: TracePricing = {
      version: "fp",
      pricing: createPricing({
        awkward: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }
      })
    };
    const e = req("r", { model: "awkward", usage: u(12345, 678, { cacheReadTokens: 0, cacheWriteTokens: 0 }) });
    const priced = priceRequest(mk([e]), e, tricky.pricing);
    expect(priced.kind).toBe("priced");
    if (priced.kind === "priced" && priced.shares) {
      expect(Object.is(priced.shares.cacheRead, 0)).toBe(true);
      expect(Object.is(priced.shares.cacheWrite, 0)).toBe(true);
    }
  });
});
