import type { SessionContentHit } from "@rivus/estela-core";
import { createSignal, onCleanup } from "solid-js";
import * as z from "zod/mini";

type Route =
  | { name: "browser"; problem?: "invalid" | "same" }
  | { name: "workspace"; traceId: string; hit?: SessionContentHit }
  | { name: "compare"; ids: [string, string] };

// Why: only catalog ids (traceIdOf) identify distinct sessions; "current" aliases another id.
const catalogId = z.string().check(z.regex(/^[0-9a-f]{24}$/));
const pair = z.tuple([catalogId, catalogId]);

export const isCatalogId = (id: string): boolean => z.safeParse(catalogId, id).success;
export const comparisonHash = (a: string, b: string): string => `#/compare/${a}/${b}`;

/** @internal */
export function parseRoute(hash: string): Route {
  if (hash === "#/compare" || hash.startsWith("#/compare/")) {
    const ids = z.safeParse(pair, hash.split("/").slice(2)).data;
    return !ids || ids[0] === ids[1]
      ? { name: "browser", problem: ids ? "same" : "invalid" }
      : { name: "compare", ids };
  }
  const match = /^#\/s\/([^/?#]+)$/.exec(hash);
  if (!match?.[1]) {
    return { name: "browser" };
  }
  try {
    return { name: "workspace", traceId: decodeURIComponent(match[1]) };
  } catch {
    return { name: "browser" };
  }
}

export function useRouter() {
  const [route, setRoute] = createSignal<Route>(parseRoute(location.hash));
  let pending: SessionContentHit | undefined;
  const openSession = (traceId: string, hit: SessionContentHit | undefined): void => {
    pending = hit;
    location.hash = `#/s/${encodeURIComponent(traceId)}`;
  };
  const onHash = () => {
    const next = parseRoute(location.hash);
    if (next.name === "workspace" && pending?.traceId === next.traceId) {
      next.hit = pending;
    }
    pending = undefined;
    setRoute(next);
  };
  window.addEventListener("hashchange", onHash);
  onCleanup(() => window.removeEventListener("hashchange", onHash));
  return { route, openSession };
}
