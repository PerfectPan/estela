import type { ReactPromise } from "react";
import { docs } from "./source.ts";

type LoadedDoc = Awaited<ReturnType<NonNullable<ReturnType<typeof docs.getPage>>["load"]>>;
type TrackedDocPromise = Promise<LoadedDoc> & ReactPromise<LoadedDoc>;

/** @internal */
export function createDocLoader(isSsr: () => boolean = () => import.meta.env.SSR) {
  const cache = new Map<string, TrackedDocPromise>();

  const isDocLoaded = (path: string): boolean => !isSsr() && cache.get(path)?.status === "fulfilled";

  function loadDoc(path: string): TrackedDocPromise {
    const page = docs.getPage(path);
    if (!page) {
      throw new Error(`unknown page: ${path}`);
    }
    if (isSsr()) {
      return page.load();
    }
    const existing = cache.get(path);
    if (existing) {
      return existing;
    }
    const tracked: TrackedDocPromise = Object.assign(
      page.load().then(
        (value) => (Object.assign(tracked, { status: "fulfilled", value }), value),
        (reason: unknown) => {
          void Object.assign(tracked, { status: "rejected", reason });
          cache.delete(path);
          throw reason;
        }
      ),
      { status: "pending" as const }
    );
    cache.set(path, tracked);
    return tracked;
  }

  return { isDocLoaded, loadDoc };
}

export const { isDocLoaded, loadDoc } = createDocLoader();
