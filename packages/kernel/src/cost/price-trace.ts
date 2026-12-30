import type { PriceableRecord, Pricing } from "@rivus/agent-kit/cost";
import type { SessionRequestUsage } from "@rivus/agent-kit/transcript";
import type { UsageRecord } from "@rivus/agent-kit/transcript/usage";
import type { EventOf, Trace } from "../schema/index.ts";
import { priceRecord } from "@rivus/agent-kit/cost";
import { laneOf, mainAgentId } from "../trace/lanes.ts";
import { compact } from "../utils.ts";

type Usage = UsageRecord["usage"];
type Billed = SessionRequestUsage;
type CacheTokens = { inputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
type Part = { model?: string; usage: Usage; single: boolean };

export type TracePricing = { readonly pricing: Pricing; readonly version: string };
export type UnpricedReason = "no-usage" | "incomplete-usage" | "no-model" | "no-price";
export const UNPRICED_REASONS: readonly UnpricedReason[] = ["no-usage", "incomplete-usage", "no-model", "no-price"];
export type CostShares = { input: number; cacheRead: number; cacheWrite: number; output: number };
type FieldsCost =
  | { kind: "priced"; usd: number; shares?: CostShares; tokens: CacheTokens }
  | { kind: "unpriced"; reason: "no-price"; models: string[]; tokens: CacheTokens }
  | { kind: "unpriced"; reason: "no-usage" | "incomplete-usage" | "no-model"; tokens: CacheTokens };
export type RequestCost = FieldsCost & { eventId: string; laneId: string };
export type CostTotal = (
  | { status: "none"; priced: 0 }
  | { status: "priced"; priced: number; usd: number; shares?: CostShares }
) & { requests: number; unpriced: Record<UnpricedReason, number>; unpricedModels: string[]; cacheHitRate?: number };
export type TraceCost = {
  version: string;
  requests: Map<string, RequestCost>;
  byOrder: readonly RequestCost[];
  total: CostTotal;
  lanes: Map<string, CostTotal>;
};

const CACHE_KEYS = ["inputTokens", "cacheReadTokens", "cacheWriteTokens"] as const;
const COUNT_KEYS = [...CACHE_KEYS, "outputTokens"] as const;
const SHARE_KEYS = ["input", "cacheRead", "cacheWrite", "output"] as const;
const hasCounts = (u: Usage | undefined): u is Usage => Boolean(u && COUNT_KEYS.some((k) => u[k] !== undefined));
const zeroShares = (): CostShares => ({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
const addShares = (a: CostShares, b: CostShares) => SHARE_KEYS.forEach((k) => (a[k] += b[k]));

function requestTokens(p: Billed): CacheTokens {
  if (hasCounts(p.usage)) {
    const { inputTokens, cacheReadTokens, cacheWriteTokens } = p.usage;
    return compact({ inputTokens, cacheReadTokens, cacheWriteTokens });
  }
  const sum: CacheTokens = {};
  for (const share of Object.values(p.usageByModel ?? {})) {
    for (const k of CACHE_KEYS) {
      if (share.usage[k] !== undefined) {
        sum[k] = (sum[k] ?? 0) + share.usage[k];
      }
    }
  }
  return sum;
}

const recordOf = (f: Billed, usage: Usage): PriceableRecord => ({
  granularity: f.granularity ?? "request",
  modelCalls: f.modelCalls,
  model: f.model,
  usage,
  usageByModel: f.usageByModel,
  pricingMultiplier: f.pricingMultiplier
});

function partsOf(p: Billed): Part[] {
  const [g, split] = [p.granularity ?? "request", Object.entries(p.usageByModel ?? {})];
  return split.length
    ? split.map(([model, s]) => ({
        model,
        usage: s.usage,
        single: g === "request" || s.modelCalls === 1 || p.modelCalls === 1
      }))
    : [{ model: p.model, usage: p.usage ?? {}, single: g === "request" || p.modelCalls === 1 }];
}

/** Probes `priceRecord` at fixed input tokens so long-context tier selection stays identical to the total price. */
function partShares(f: Billed, part: Part, pricing: Pricing): CostShares | undefined {
  const u = part.usage;
  const [input, read, write] = [u.inputTokens ?? 0, u.cacheReadTokens ?? 0, u.cacheWriteTokens ?? 0];
  if (read + write > input) {
    return undefined;
  }
  const clean = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);
  const base = {
    granularity: part.single ? "request" : (f.granularity ?? "request"),
    modelCalls: part.single ? 1 : undefined,
    model: part.model,
    usageByModel: undefined
  };
  const cost = (probe: Usage) =>
    priceRecord({ ...recordOf(f, probe), ...base }, pricing).parts[0]?.cost?.costUsd ?? Number.NaN;
  const [total, noOut] = [cost(u), cost({ ...u, outputTokens: 0 })];
  if (input === 0) {
    return { input: 0, cacheRead: 0, cacheWrite: 0, output: clean(total - noOut) };
  }
  const per = cost({ inputTokens: input }) / input;
  const wCost = cost({ inputTokens: input, cacheWriteTokens: write, cacheWrite1hTokens: u.cacheWrite1hTokens });
  const shares = {
    input: clean(per * (input - read - write)),
    cacheRead: read === 0 ? 0 : clean(cost({ inputTokens: input, cacheReadTokens: read }) - per * (input - read)),
    cacheWrite: write === 0 ? 0 : clean(wCost - per * (input - write)),
    output: clean(total - noOut)
  };
  return Object.values(shares).every(Number.isFinite) ? shares : undefined;
}

function priceFields(f: Billed, pricing: Pricing): FieldsCost {
  const [tokens, parts] = [requestTokens(f), partsOf(f)];
  const reason = !parts.some((p) => hasCounts(p.usage))
    ? "no-usage"
    : parts.some((p) => p.usage.inputTokens === undefined || p.usage.outputTokens === undefined)
      ? "incomplete-usage"
      : undefined;
  if (reason) {
    return { kind: "unpriced", reason, tokens };
  }
  const zero = parts.every(
    ({ usage: u }) => !u.inputTokens && !u.outputTokens && !u.cacheReadTokens && !u.cacheWriteTokens
  );
  if (zero) {
    return { kind: "priced", usd: 0, shares: zeroShares(), tokens };
  }
  if (parts.some((p) => p.model === undefined)) {
    return { kind: "unpriced", reason: "no-model", tokens };
  }
  const missing = parts.flatMap((p) => (pricing.priceOf(p.model!) === undefined ? [p.model!] : []));
  if (missing.length) {
    return { kind: "unpriced", reason: "no-price", models: [...new Set(missing)], tokens };
  }
  const usd = priceRecord(recordOf(f, f.usage ?? {}), pricing).parts.reduce(
    (s, p) => s + (p.cost?.costUsd ?? Number.NaN),
    0
  );
  if (!Number.isFinite(usd)) {
    return { kind: "unpriced", reason: "no-price", models: parts.map((p) => p.model!), tokens };
  }
  let shares: CostShares | undefined = zeroShares();
  for (const part of parts) {
    const own = partShares(f, part, pricing);
    if (!own) {
      shares = undefined;
      break;
    }
    addShares(shares, own);
  }
  if (
    shares &&
    Math.abs(shares.input + shares.cacheRead + shares.cacheWrite + shares.output - usd) > 1e-9 * Math.max(1, usd)
  ) {
    shares = undefined;
  }
  return shares ? { kind: "priced", usd, shares, tokens } : { kind: "priced", usd, tokens };
}

/** @internal */
export const priceRequest = (trace: Trace, e: EventOf<"request">, pricing: Pricing): RequestCost => ({
  ...priceFields(e.payload, pricing),
  eventId: e.id,
  laneId: laneOf(e, mainAgentId(trace))
});

export function sumCosts(costs: Iterable<FieldsCost>): CostTotal {
  let [requests, priced, usd, input, read, hitKnown] = [0, 0, 0, 0, 0, false];
  const unpriced: Record<UnpricedReason, number> = {
    "no-usage": 0,
    "incomplete-usage": 0,
    "no-model": 0,
    "no-price": 0
  };
  const unpricedModels = new Set<string>();
  let shares: CostShares | undefined = zeroShares();
  for (const c of costs) {
    requests += 1;
    if (c.tokens.inputTokens !== undefined && c.tokens.cacheReadTokens !== undefined) {
      [input, read, hitKnown] = [input + c.tokens.inputTokens, read + c.tokens.cacheReadTokens, true];
    }
    if (c.kind === "unpriced") {
      unpriced[c.reason] += 1;
      if (c.reason === "no-price") {
        c.models.forEach((m) => unpricedModels.add(m));
      }
      continue;
    }
    [priced, usd] = [priced + 1, usd + c.usd];
    if (shares && c.shares) {
      addShares(shares, c.shares);
    } else {
      shares = undefined;
    }
  }
  const cacheHitRate = hitKnown && input > 0 ? read / input : undefined;
  const base = compact({ requests, unpriced, unpricedModels: [...unpricedModels], cacheHitRate });
  return priced === 0
    ? { ...base, status: "none", priced: 0 }
    : compact({ ...base, status: "priced" as const, priced, usd, shares });
}

export function priceTrace(trace: Trace, pricing: TracePricing): TraceCost {
  const [byOrder, requests, byLane]: [RequestCost[], Map<string, RequestCost>, Map<string, RequestCost[]>] = [
    [],
    new Map(),
    new Map()
  ];
  for (const e of trace.events) {
    if (e.kind !== "request") {
      continue;
    }
    const cost = priceRequest(trace, e, pricing.pricing);
    byOrder.push(cost);
    requests.set(e.id, cost);
    const lane = byLane.get(cost.laneId) ?? [];
    lane.push(cost);
    byLane.set(cost.laneId, lane);
  }
  const lanes = new Map([...byLane].map(([id, list]) => [id, sumCosts(list)]));
  return { version: pricing.version, requests, byOrder, total: sumCosts(byOrder), lanes };
}

export const costOfEvents = (cost: TraceCost, eventIds: Iterable<string>): CostTotal =>
  sumCosts([...eventIds].flatMap((id) => (cost.requests.has(id) ? [cost.requests.get(id)!] : [])));

export const priceRequestUsage = (requests: readonly SessionRequestUsage[], pricing: Pricing): CostTotal =>
  sumCosts(requests.map((f) => priceFields(f, pricing)));
