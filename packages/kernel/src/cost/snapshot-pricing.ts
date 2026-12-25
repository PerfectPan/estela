import type { TracePricing } from "./price-trace.ts";
import { createPricing } from "@rivus/agent-kit/cost";
import { litellmPrices, litellmPricesVersion } from "@rivus/agent-kit/cost/prices";

let snapshot: TracePricing | undefined;

/** Built on first use so bundles that never price drop the LiteLLM table. */
export function snapshotPricing(): TracePricing {
  return (snapshot ??= { pricing: createPricing(litellmPrices), version: litellmPricesVersion });
}
