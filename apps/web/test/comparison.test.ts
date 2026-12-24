// @vitest-environment happy-dom
import type { TraceViewResult } from "@rivus/estela-core";
import { createRoot, createSignal } from "solid-js";
import { describe, expect, it } from "vite-plus/test";
import { createComparisonLoads } from "../src/comparison/screen.tsx";
import { chartData } from "../src/comparison/context-chart.tsx";
import { baseTrace, driverOf, fullView, tick } from "./support/fixtures.ts";

const viewOf = (id: string) => fullView({ ...baseTrace, session: { id } }, id, undefined, {});

describe("comparison", () => {
  it("computes shared-axis context chart data with gaps, zeroes, compactions, and 120-slot grouping", () => {
    const sm = chartData({ input: [0, undefined, 2], compactions: [2] }, { input: [12], compactions: [] });
    expect(sm).toMatchObject({ step: 1, slots: 3, peak: 12 });
    expect([sm.rows[0]?.bars.map((b) => b.value), sm.rows[0]?.markers]).toEqual([[0, undefined, 2], [2]]);

    const input = Array.from({ length: 1199 }, (_, i) => (i === 888 ? 1_000_000 : i));
    const big = chartData({ input, compactions: [1, 2, 3, 1199] }, { input: [undefined, undefined], compactions: [] });
    expect([big.slots, big.peak, big.rows[0]?.markers]).toEqual([120, 1_000_000, [0, 120]]);
    expect(big.rows[0]?.bars[88]).toEqual({ from: 881, to: 890, value: big.peak });
    expect(big.rows[0]?.bars.at(-1)).toEqual({ from: 1191, to: 1199, value: 1198 });
    expect(big.rows[1]?.bars[0]?.value).toBeUndefined();
  });

  it("serializes loads/retries, retains ids across swaps, and cancels replaced streams", async () => {
    const [ids, change] = createSignal<[string, string]>(["a", "b"]);
    const [opened, cancelled]: [string[], string[]] = [[], []];
    const waiting = new Map<string, PromiseWithResolvers<TraceViewResult>>();
    const driver = driverOf({
      open: (id, onProgress, signal) => {
        opened.push(id);
        onProgress({ bytesRead: 40, totalBytes: 80 });
        const gate = Promise.withResolvers<TraceViewResult>();
        waiting.set(id, gate);
        signal.addEventListener("abort", () => cancelled.push(id), { once: true });
        return gate.promise;
      }
    });
    const p = createRoot((dispose) => ({ ...createComparisonLoads(ids, async () => driver), dispose }));
    await tick();
    expect([p.a().state(), p.b().state()]).toEqual([{ status: "loading", bytesRead: 40, totalBytes: 80 }, undefined]);
    waiting.get("a")!.reject(new Error("unknown trace id: a"));
    await tick();
    expect(p.a().state()?.status).toBe("error");
    p.a().retry();
    await tick();
    expect(opened).toEqual(["a", "b"]);
    waiting.get("b")!.resolve(viewOf("b"));
    await tick();
    expect([p.b().session()?.traceId, opened]).toEqual(["b", ["a", "b", "a"]]);
    waiting.get("a")!.resolve(viewOf("a"));
    await tick();
    change(["b", "a"]);
    await tick();
    expect([p.a().session()?.traceId, p.b().session()?.traceId]).toEqual(["b", "a"]);
    change(["b", "c"]);
    await tick();
    expect(cancelled).toEqual(["a", "a"]);
    change(["d", "c"]);
    p.dispose();
    waiting.get("c")!.resolve(viewOf("c"));
    await tick();
    expect([opened, cancelled]).toEqual([
      ["a", "b", "a", "c"],
      ["a", "a", "b", "c"]
    ]);
  });
});
