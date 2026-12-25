import type { EventOf, Trace } from "../schema/index.ts";
import type { TracePricing } from "../cost/price-trace.ts";
import type { ToolBreakdown } from "./bottlenecks.ts";
import { priceTrace } from "../cost/price-trace.ts";
import { laneOf, mainAgentId } from "../trace/lanes.ts";
import { projectBottlenecks } from "./bottlenecks.ts";
import { fold } from "./fold.ts";
import { isWholeRequest, requestTokensPerSecond } from "./tokens-per-second.ts";

type Request = EventOf<"request">;
export type Reading =
  | { status: "unavailable"; partial?: { recorded: number; total: number } }
  | { status: "complete"; value: number }
  | { status: "partial"; value: number; partial?: { recorded: number; total: number }; shortened: boolean };
export type ComparedReading = { a: Reading; b: Reading; delta?: number };

const nonneg = (v: number | undefined): number | undefined =>
  v !== undefined && v >= 0 && Number.isFinite(v) ? v : undefined;

function reading(value: number | undefined, recorded = 0, total = 0, shortened = false): Reading {
  const [valid, partial] = [nonneg(value), recorded < total ? { recorded, total } : undefined];
  if (valid === undefined) {
    return partial ? { status: "unavailable", partial } : { status: "unavailable" };
  }
  return !partial && !shortened
    ? { status: "complete", value: valid }
    : partial
      ? { status: "partial", value: valid, partial, shortened }
      : { status: "partial", value: valid, shortened };
}

const compare = (a: Reading, b: Reading, ok = true): ComparedReading =>
  ok && a.status === "complete" && b.status === "complete" ? { a, b, delta: b.value - a.value } : { a, b };

const shortModel = ({ payload }: Request, name?: string) =>
  payload.$truncated?.some((p) =>
    name === undefined ? p[0] === "model" : p[0] === "usageByModel" && p[1] === name && p.length === 2
  );

const badUsage = (u: Request["payload"]["usage"]) =>
  u &&
  [u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens, u.cacheWrite1hTokens].some(
    (v) => v !== undefined && nonneg(v) === undefined
  );

function forPricing(e: Request): Request {
  const { usage, usageByModel, pricingMultiplier } = e.payload;
  const split = Object.entries(usageByModel ?? {});
  if (badUsage(usage) || split.some(([, part]) => badUsage(part.usage))) {
    return { ...e, payload: {} };
  }
  const badMult = pricingMultiplier !== undefined && nonneg(pricingMultiplier) === undefined;
  const badModel = split.length ? split.some(([n]) => shortModel(e, n)) : shortModel(e);
  return badMult || badModel ? { ...e, payload: split.length ? {} : { usage } } : e;
}

function collectContextAndModels(trace: Trace, main: string, usage: boolean, compact: boolean) {
  const [ctxInput, compactions]: [(number | undefined)[], number[]] = [[], []];
  const models = new Set<string>();
  for (const e of trace.events) {
    if (laneOf(e, main) === main) {
      if (e.kind === "request" && isWholeRequest(e)) {
        ctxInput.push(usage ? nonneg(e.payload.usage?.inputTokens) : undefined);
      } else if (compact && e.kind === "compaction") {
        compactions.push(ctxInput.length);
      }
    }
    if (e.kind === "request") {
      if (e.payload.model?.trim() && !shortModel(e)) {
        models.add(e.payload.model);
      }
      Object.keys(e.payload.usageByModel ?? {}).forEach((n) => {
        if (n.trim() && !shortModel(e, n)) {
          models.add(n);
        }
      });
    }
  }
  return { ctxInput, compactions, models };
}

function durationReading(trace: Trace, records: readonly Request[], summary: ReturnType<typeof fold>) {
  const markers = trace.events.flatMap((e) =>
    e.kind === "system" && e.payload.type === "turn_duration" ? [e.payload.durationMs] : []
  );
  const timed = markers.some((ms) => ms !== undefined);
  const durations = timed ? markers : records.map((e) => e.payload.durationMs);
  const scopes = new Set(records.map((e) => e.payload.granularity ?? "request"));
  const durBasis = timed ? "turn" : scopes.size === 1 ? scopes.values().next().value : undefined;
  const durValid = durations.every((ms) => ms === undefined || nonneg(ms) !== undefined);
  const durTotal = timed ? Math.max(markers.length, summary.turns ?? 0) : records.length;
  return {
    durBasis,
    duration: reading(
      durValid ? summary.durationMs : undefined,
      durations.filter((ms) => nonneg(ms) !== undefined).length,
      durTotal
    )
  };
}

function snapshot(trace: Trace, pricing: TracePricing) {
  const [summary, records] = [fold(trace), trace.events.filter((e) => e.kind === "request")];
  const cost = priceTrace({ ...trace, events: records.map(forPricing) }, pricing);
  const { tools, requests, aggregates, peaks, unpairedResults } = projectBottlenecks(trace, cost);
  const [usage, compact, main] = [
    trace.capabilities.includes("usage"),
    trace.capabilities.includes("compaction"),
    mainAgentId(trace)
  ];
  const { ctxInput, compactions, models } = collectContextAndModels(trace, main, usage, compact);
  const { durBasis, duration } = durationReading(trace, records, summary);
  const tokens = (field: "inputTokens" | "outputTokens") => {
    const amounts = records.map((e) => e.payload.usage?.[field]);
    const valid = amounts.every((v) => v === undefined || nonneg(v) !== undefined);
    return reading(valid ? summary[field] : undefined, amounts.filter((v) => v !== undefined).length, records.length);
  };
  const cacheCount = cost.byOrder.filter(
    ({ tokens: t }) => t.inputTokens !== undefined && t.cacheReadTokens !== undefined
  ).length;
  const validCache = cost.byOrder.every(
    ({ tokens: { inputTokens: i, cacheReadTokens: r } }) => r === undefined || i === undefined || (r >= 0 && r <= i)
  );
  const peak = (k: keyof typeof peaks, on: boolean) =>
    reading(on ? peaks[k]?.value : undefined, peaks[k]?.count ?? 0, requests);
  const { title, cwd, startedAt } = trace.session;
  const start =
    startedAt !== undefined && startedAt > 0 && Number.isFinite(new Date(startedAt).getTime()) ? startedAt : undefined;
  return {
    info: {
      agent: trace.agent,
      agentVersion: trace.agentVersion,
      title,
      cwd,
      startedAt: start,
      models: [...models],
      capabilities: trace.capabilities,
      aggregates,
      skipped: trace.skipped.reduce((n, entry) => n + (entry.count ?? 1), 0),
      unpairedResults,
      context: { input: ctxInput, compactions }
    },
    durBasis,
    turns: reading(summary.turns),
    requests: reading(summary.requests === undefined || (aggregates > 0 && !requests) ? undefined : requests),
    input: tokens("inputTokens"),
    output: tokens("outputTokens"),
    duration,
    speed: reading(
      summary.tokensPerSecond,
      records.filter((e) => requestTokensPerSecond(e) !== undefined).length,
      requests
    ),
    compactions: reading(summary.compactions),
    subagents: reading(summary.subagents),
    failedTools: reading(trace.events.some((e) => e.kind === "tool_result") ? summary.failedTools : undefined),
    usd: reading(
      usage && cost.total.status === "priced" ? cost.total.usd : undefined,
      usage ? cost.total.priced : 0,
      records.length
    ),
    cache: reading(usage && validCache ? cost.total.cacheHitRate : undefined, cacheCount, records.length),
    peaks: {
      input: peak("input", usage),
      output: peak("output", usage),
      duration: peak("duration", trace.capabilities.includes("durations")),
      usd: peak("usd", usage)
    },
    tools
  };
}

const val = (r: Reading) => (r.status === "unavailable" ? 0 : r.value);

export function compareSessions(first: Trace, second: Trace, pricing: TracePricing) {
  const [a, b] = [snapshot(first, pricing), snapshot(second, pricing)];
  const tools = [...new Set([...a.tools.keys(), ...b.tools.keys()])].map((name) => {
    const [ta, tb] = [a.tools.get(name), b.tools.get(name)];
    const m = (read: (t: ToolBreakdown) => Reading) =>
      compare(ta ? read(ta) : reading(undefined), tb ? read(tb) : reading(undefined), name !== undefined);
    return {
      name,
      calls: m((t) => reading(t.calls)),
      paired: m((t) => reading(t.paired)),
      failures: m((t) => reading(t.status === "paired" ? t.failures.count : undefined)),
      failureRate: m((t) => reading(t.status === "paired" ? t.failures.rate : undefined)),
      elapsed: m((t) =>
        t.status === "paired" ? reading(t.timing?.totalMs, t.timing?.count ?? 0, t.paired) : reading(undefined)
      ),
      bytes: m((t) =>
        t.status === "paired"
          ? reading(t.output?.bytes, t.output?.count ?? 0, t.paired, t.output?.shortened)
          : reading(undefined)
      )
    };
  });
  tools.sort((x, y) => {
    const order = val(y.calls.a) + val(y.calls.b) - (val(x.calls.a) + val(x.calls.b));
    return order || x.name === y.name
      ? order
      : x.name !== undefined && (y.name === undefined || x.name < y.name)
        ? -1
        : 1;
  });
  const side = (s: typeof a, other: typeof a) => ({
    ...s.info,
    durationBasis: s.durBasis,
    unique: s.info.capabilities.filter((k) => !other.info.capabilities.includes(k))
  });
  return {
    a: side(a, b),
    b: side(b, a),
    version: pricing.version,
    totals: {
      usd: compare(a.usd, b.usd),
      cache: compare(a.cache, b.cache),
      input: compare(a.input, b.input),
      output: compare(a.output, b.output),
      duration: compare(a.duration, b.duration, a.durBasis !== undefined && a.durBasis === b.durBasis),
      speed: compare(a.speed, b.speed),
      turns: compare(a.turns, b.turns),
      requests: compare(a.requests, b.requests),
      compactions: compare(a.compactions, b.compactions),
      subagents: compare(a.subagents, b.subagents),
      failedTools: compare(a.failedTools, b.failedTools)
    },
    peaks: {
      input: compare(a.peaks.input, b.peaks.input),
      output: compare(a.peaks.output, b.peaks.output),
      duration: compare(a.peaks.duration, b.peaks.duration),
      usd: compare(a.peaks.usd, b.peaks.usd)
    },
    tools
  };
}

export type SessionComparison = ReturnType<typeof compareSessions>;
