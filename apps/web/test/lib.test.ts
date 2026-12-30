import type { CostTotal, RequestCost, TraceEvent } from "@rivus/estela-kernel";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { applyLocale, preferredLocale } from "@/i18n/locale.ts";
import * as cost from "../src/lib/cost-text.ts";
import {
  escapeBidi,
  exitCode,
  isShortened,
  previewText,
  rowText,
  toolTarget,
  unwrapDisplayPrompt
} from "../src/lib/event-text.ts";
import * as fmt from "../src/lib/format.ts";

const now = new Date(2026, 8, 23, 12, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 8, d, h, m).getTime();
const Z = { "no-usage": 0, "incomplete-usage": 0, "no-model": 0, "no-price": 0 };
const src = { id: "e", seq: 0, ts: 1, source: { file: "0", offset: 0, length: 1, line: 1 } };
const baseP = {
  status: "priced" as const,
  requests: 2,
  priced: 2,
  usd: 1.5,
  unpriced: Z,
  unpricedModels: [] as string[]
};
const baseN: Extract<CostTotal, { status: "none" }> = {
  status: "none",
  requests: 0,
  priced: 0,
  unpriced: Z,
  unpricedModels: []
};
const priced = (o?: Partial<Extract<CostTotal, { status: "priced" }>>): CostTotal => ({ ...baseP, ...o });
const none = (o?: Partial<Extract<CostTotal, { status: "none" }>>): CostTotal => ({ ...baseN, ...o });

describe("lib", () => {
  beforeAll(() => vi.stubGlobal("document", { documentElement: { lang: "en" } }));
  afterEach(() => applyLocale("en"));
  afterAll(() => vi.unstubAllGlobals());

  it("formats tokens, rates, durations, USD, and locale dates", () => {
    expect([0, 999.4, 999.5, 118_400, 999_960, 1_250_000, 173_700_000].map(fmt.formatTokens).join(",")).toBe(
      "0,999,1k,118.4k,1M,1.25M,173.7M"
    );
    expect([
      fmt.elapsedFrom(undefined, 1000),
      fmt.elapsedFrom(0, 1000),
      fmt.elapsedFrom(-5, 1000),
      fmt.elapsedFrom(5000, 0),
      fmt.elapsedFrom(500, 1000),
      fmt.elapsedFrom(66_000, 1000)
    ]).toEqual(["", "", "", "", "", "1:05"]);
    expect([0, 0.0423, 45.16].map((v) => fmt.formatTokensPerSecond(v, "en")).join(",")).toBe(
      "0 tok/s,0.042 tok/s,45.2 tok/s"
    );
    expect([fmt.formatInterval(1.25, "en"), fmt.formatInterval(1250, "zh-CN")]).toEqual(["1.25 ms", "1.25秒"]);
    expect([fmt.formatBytes(0, "en"), fmt.formatBytes(4096, "en")]).toEqual(["0 B", "4.1 kB"]);
    expect([1e-4, 0.9999, 1].map((r) => fmt.formatFailureRate(r, "en"))).toEqual(["0.01%", ">99.9%", "100%"]);
    expect([45_000, 63 * 60_000].map((ms) => fmt.formatDuration(ms, "en"))).toEqual(["45s", "1h 03m"]);
    expect([0, 400, -400].map((ms) => fmt.formatDuration(ms, "en"))).toEqual(["0s", "400 ms", "-400 ms"]);
    expect([0, 400].map((ms) => fmt.formatDuration(ms, "zh-CN"))).toEqual(["0秒", "400毫秒"]);
    expect([72 * 60_000, 120 * 60_000].map((ms) => fmt.formatDuration(ms, "zh-CN"))).toEqual(["1小时12分", "2小时"]);
    expect([fmt.formatNumber(2310, "en"), fmt.formatOptional(undefined, String, "—")]).toEqual(["2,310", "—"]);
    const usd = [1234.5, 0.0034, 1e-5, 0].map((v) => fmt.formatUsd(v, "en")).join(",");
    expect(usd).toBe("$1,234.50,$0.0034,<$0.0001,$0.00");
    expect([fmt.formatUsd(12.3, "zh-CN"), fmt.formatPercent(0.934, "en")]).toEqual(["$12.30", "93%"]);

    const bk = [at(23, 9), at(22, 23, 59), at(21, 8), at(19, 8)].map((ts) => fmt.dayBucket(ts, now));
    expect(bk.map((b) => b.kind)).toEqual(["today", "yesterday", "week", "day"]);
    expect(fmt.bucketKey(bk[3]!)).toBe(fmt.bucketKey(fmt.dayBucket(at(19, 22), now)));
    expect([fmt.relativeDay(0, "en"), fmt.relativeDay(-1, "zh-CN")]).toEqual(["Today", "昨天"]);
    expect(fmt.formatWhen(at(23, 14, 2), "en", now)).toBe("today 14:02");
    expect(fmt.formatActive(at(21, 10), "zh-CN", now)).toBe("周一");
    expect(fmt.formatDayHeading(at(12, 10), "en", now)).toBe("Sat, Sep 12");
    expect(fmt.formatDayHeading(at(12, 10), "zh-CN", now)).toBe("9月12日周六");
    expect(fmt.formatDate(at(12, 10), "en", now)).not.toBe(fmt.formatDate(at(12, 10), "zh-CN", now));
  });

  it("formats costs and event text without turning unknown into $0", () => {
    expect(cost.listCostText(undefined, undefined)).toBe("—");
    expect(cost.listCostText(3, { status: "priced", usd: 0, unpricedRequests: 0 })).toBe("$0.00");
    expect(cost.listCostText(3, { status: "priced", usd: 0.42, unpricedRequests: 2 })).toBe("$0.42 · 2 unpriced");
    expect(cost.listCostText(3, { status: "none", unpricedRequests: 3 })).toBe("cost unavailable");

    expect(cost.costHeadline(priced())).toEqual({ kind: "priced", value: "$1.50" });
    expect(cost.costShort(priced({ usd: 0.0042 }))).toBe("$0.0042");
    const part = priced({ requests: 40, priced: 37, usd: 2, unpriced: { ...Z, "no-price": 3 } });
    expect(cost.costHeadline(part)).toEqual({ kind: "priced", value: "$2.00", note: "3 of 40 requests unpriced" });
    applyLocale("zh-CN");
    const zh = cost.costHeadline(part);
    expect(zh.kind === "priced" && zh.note).toBe("40 个请求中有 3 个未计价");
    applyLocale("en");

    const u = none({ requests: 3, unpriced: { ...Z, "no-usage": 1, "no-price": 2 }, unpricedModels: ["a", "b", "c"] });
    const uh = cost.costHeadline(u);
    expect(uh.kind === "unavailable" && uh.note).toBe("1 × no usage recorded, 2 × no price for a, b and 1 more");
    expect([cost.costShort(u), cost.costShort(none()), cost.costHeadline(none()).kind]).toEqual([
      "cost unavailable",
      "",
      "empty"
    ]);

    const shares = { input: 0.1, cacheRead: 0.05, cacheWrite: 0.15, output: 0.2 };
    const tokens = { inputTokens: 1000, cacheReadTokens: 900, cacheWriteTokens: 50 };
    const req: RequestCost = { kind: "priced", eventId: "r", laneId: "main", usd: 0.5, shares, tokens };
    expect(cost.requestCostText(req)).toBe("$0.50");
    const rd = cost.requestCostDetail(req).join("|");
    expect(rd).toBe("input $0.10|cache read $0.05|cache write $0.15|output $0.20|90% cache hits");
    const noP: RequestCost = {
      kind: "unpriced",
      eventId: "r",
      laneId: "main",
      reason: "no-price",
      models: ["x"],
      tokens: {}
    };
    expect([cost.requestCostText(noP), cost.requestCostDetail(noP)]).toEqual(["Cost unavailable: no price for x", []]);
    expect(cost.priceVersionText("2026-11-02+ff3983c1f627+122")).toBe("LiteLLM 2026-11-02 · ff3983c");
    expect(cost.priceVersionText("custom")).toBe("custom");

    expect(escapeBidi("rm \u202Etxt\u2066a\u2069")).toBe("rm <U+202E>txt<U+2066>a<U+2069>");
    expect([previewText("ls \u202Dx"), escapeBidi("plain \u05E2\u05D1")]).toEqual([
      "ls <U+202D>x",
      "plain \u05E2\u05D1"
    ]);
    expect([toolTarget("ls"), toolTarget({ description: "b", command: "git" })]).toEqual(["ls", "git"]);
    expect([toolTarget({ command: " ", file_path: "a.ts" }), toolTarget({ cmd: ["git", "log"] })]).toEqual([
      "a.ts",
      "git log"
    ]);
    expect([toolTarget({ command: ["git", 1] }), toolTarget(undefined)]).toEqual(['{"command":["git",1]}', ""]);

    const evs: TraceEvent[] = [
      { ...src, kind: "tool_result", payload: { callId: "c", output: "done" } },
      { ...src, kind: "request", payload: { model: "m", finishReason: "end_turn" } },
      { ...src, kind: "hook", payload: { type: "hook_success", event: "PreToolUse" } },
      { ...src, kind: "unknown", payload: { type: "mystery" } },
      { ...src, kind: "system", payload: { durationMs: 5 } },
      { ...src, kind: "compaction", payload: { trigger: "auto" } }
    ];
    const rt = evs.map((e) => rowText(e).text).join("|");
    expect(rt).toBe('done|m · finish end_turn|PreToolUse|mystery|{"durationMs":5}|');
    const res: TraceEvent = {
      ...src,
      kind: "tool_result",
      payload: { callId: "c", exitCode: 2, $truncated: [["output"]] }
    };
    expect([isShortened(res), isShortened(undefined), exitCode(res)]).toEqual([true, false, 2]);
    expect(exitCode({ ...src, kind: "hook", payload: { type: "h", exitCode: 1 } })).toBeUndefined();

    expect(unwrapDisplayPrompt("<USER_REQUEST>\n  Fix the bug  \n</USER_REQUEST>")).toBe("Fix the bug");
    expect(unwrapDisplayPrompt("  <USER_REQUEST>Trimmed</USER_REQUEST> trailing")).toBe("Trimmed");
    expect(unwrapDisplayPrompt("<USER_REQUEST>Unclosed")).toBe("Unclosed");
    expect(unwrapDisplayPrompt("<USER_REQUEST>Cut mid-tag </")).toBe("Cut mid-tag");
    expect(unwrapDisplayPrompt("<USER_REQUEST>Cut mid-tag </USER_")).toBe("Cut mid-tag");
    expect(unwrapDisplayPrompt("<USER_REQUEST>Keep </div>")).toBe("Keep </div>");
    expect(unwrapDisplayPrompt("<USER_REQUEST>   </USER_REQUEST>")).toBe("<USER_REQUEST>   </USER_REQUEST>");
    expect(unwrapDisplayPrompt("Plain prompt")).toBe("Plain prompt");

    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v)
    });
    store.set("estela-lang", "zh-CN");
    expect(preferredLocale(["en-US"])).toBe("zh-CN");
    store.set("estela-locale", "en");
    expect(preferredLocale(["zh-CN"])).toBe("en");
    store.set("estela-locale", "invalid");
    expect(preferredLocale(["en-US"])).toBe("zh-CN");
  });
});
