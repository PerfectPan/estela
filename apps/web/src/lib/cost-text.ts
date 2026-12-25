import type { SessionRowCost } from "@rivus/estela-core";
import { UNPRICED_REASONS, type CostTotal, type RequestCost, type UnpricedReason } from "@rivus/estela-kernel";
import { dash, num, percent, usd } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";

const NAMED = 2;
const SHARE_KEYS = ["input", "cacheRead", "cacheWrite", "output"] as const;
const shareLine = (k: (typeof SHARE_KEYS)[number], v: number) =>
  t("cost.share", { label: t(`cost.${k}`), value: usd(v) });
const partialShort = (amount: number, unpriced: number) =>
  unpriced > 0 ? t("cost.partialShort", { value: usd(amount), count: num(unpriced) }) : usd(amount);

export function priceVersionText(version: string): string {
  const [date, commit] = version.split("+");
  return date && commit ? t("cost.version", { date, commit: commit.slice(0, 7) }) : version;
}
export const costBasisText = (version: string) => t("cost.basis", { version: priceVersionText(version) });

function reasonText(reason: UnpricedReason, models: readonly string[]): string {
  if (reason !== "no-price") {
    return t(`cost.reasons.${reason}`);
  }
  const named = models.slice(0, NAMED).join(", ");
  const list =
    models.length > NAMED ? t("cost.moreModels", { models: named, count: num(models.length - NAMED) }) : named;
  return t("cost.reasons.no-price", { models: list });
}

function unpricedText(total: CostTotal): string {
  const present = UNPRICED_REASONS.filter((r) => total.unpriced[r] > 0);
  return present.length === 1
    ? reasonText(present[0]!, total.unpricedModels)
    : present
        .map((r) =>
          t("cost.reasonCount", { count: num(total.unpriced[r]), reason: reasonText(r, total.unpricedModels) })
        )
        .join(t("inspector.listSeparator"));
}

export type CostHeadline =
  | { readonly kind: "empty"; readonly value: string }
  | { readonly kind: "unavailable"; readonly value: string; readonly note: string }
  | { readonly kind: "priced"; readonly value: string; readonly note?: string };

export function costHeadline(total: CostTotal): CostHeadline {
  if (total.requests === 0) {
    return { kind: "empty", value: dash() };
  }
  if (total.status === "none") {
    return { kind: "unavailable", value: t("cost.unavailable"), note: unpricedText(total) };
  }
  const value = usd(total.usd);
  return total.priced < total.requests
    ? {
        kind: "priced",
        value,
        note: t("cost.partial", { unpriced: num(total.requests - total.priced), total: num(total.requests) })
      }
    : { kind: "priced", value };
}

export const costShort = (total: CostTotal) =>
  total.requests === 0
    ? ""
    : total.status === "none"
      ? t("cost.unavailableShort")
      : partialShort(total.usd, total.requests - total.priced);

export const listCostText = (requests: number | undefined, cost: SessionRowCost | undefined) =>
  !requests || !cost
    ? dash()
    : cost.status === "none"
      ? t("cost.unavailableShort")
      : partialShort(cost.usd, cost.unpricedRequests);

export const requestCostText = (cost: RequestCost) =>
  cost.kind === "priced"
    ? usd(cost.usd)
    : t("cost.requestUnavailable", { reason: reasonText(cost.reason, cost.reason === "no-price" ? cost.models : []) });

export function requestCostDetail(cost: RequestCost): string[] {
  const s = cost.kind === "priced" ? cost.shares : undefined;
  const { inputTokens, cacheReadTokens, cacheWriteTokens } = cost.tokens;
  return [
    ...(s
      ? [
          shareLine("input", s.input),
          ...(cacheReadTokens !== undefined ? [shareLine("cacheRead", s.cacheRead)] : []),
          ...(cacheWriteTokens !== undefined ? [shareLine("cacheWrite", s.cacheWrite)] : []),
          shareLine("output", s.output)
        ]
      : []),
    ...(inputTokens && cacheReadTokens !== undefined
      ? [t("cost.hitRate", { value: percent(cacheReadTokens / inputTokens) })]
      : [])
  ];
}

export const totalCostDetail = (total: CostTotal): string[] => [
  ...(total.status === "priced" && total.shares ? SHARE_KEYS.map((k) => shareLine(k, total.shares![k])) : []),
  ...(total.cacheHitRate !== undefined ? [t("cost.hitRate", { value: percent(total.cacheHitRate) })] : [])
];
