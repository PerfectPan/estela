import type { EventOf, Trace } from "../schema/index.ts";
import type { TraceCost } from "../cost/price-trace.ts";
import * as z from "zod/mini";
import { isRecordedTs, utf8Bytes } from "../utils.ts";
import { isWholeRequest, usableDurationMs } from "./tokens-per-second.ts";
import { pairToolResults } from "./tool-results.ts";

type Call = EventOf<"tool_call">;
type Result = EventOf<"tool_result">;
type Request = EventOf<"request">;
const stringOutput = z.string();

export type ToolTiming = { count: number; totalMs: number; averageMs: number; maxMs: number; slowest: Call };
export type ToolOutput = { count: number; bytes: number; shortened: boolean; largestBytes: number; largest: Result };
export type ToolFailures =
  | { status: "none"; count: 0; rate: 0 }
  | { status: "some"; count: number; rate: number; first: Result };
export type ToolBreakdown =
  | { status: "unpaired"; first: Call; calls: number; paired: 0 }
  | {
      status: "paired";
      first: Call;
      calls: number;
      paired: number;
      failures: ToolFailures;
      timing?: ToolTiming;
      output?: ToolOutput;
    };

type ToolAcc = {
  first: Call;
  calls: number;
  paired: number;
  failures: number;
  firstFailure?: Result;
  timing?: ToolTiming;
  output?: ToolOutput;
};
type Peak = { count: number; value: number; event: Request };

function recordPair(tool: ToolAcc, call: Call, result: Result): void {
  tool.paired += 1;
  if (result.payload.isError === true) {
    tool.failures += 1;
    if (!tool.firstFailure || result.seq < tool.firstFailure.seq) {
      tool.firstFailure = result;
    }
  }
  // Why: a kit reader can carry the previous timestamp forward; equal times do not prove a 0 ms run.
  const ms = result.ts - call.ts;
  if (isRecordedTs(call.ts) && isRecordedTs(result.ts) && ms > 0) {
    const t = (tool.timing ??= { count: 0, totalMs: 0, averageMs: 0, maxMs: ms, slowest: call });
    t.count += 1;
    t.totalMs += ms;
    t.averageMs = t.totalMs / t.count;
    if (ms > t.maxMs) {
      [t.maxMs, t.slowest] = [ms, call];
    }
  }
  const { output, $truncated } = result.payload;
  if (output == null) {
    return;
  }
  const bytes = utf8Bytes(z.safeParse(stringOutput, output).data ?? JSON.stringify(output));
  const vol = (tool.output ??= { count: 0, bytes: 0, shortened: false, largestBytes: bytes, largest: result });
  vol.count += 1;
  vol.bytes += bytes;
  vol.shortened ||= $truncated?.some((p) => p[0] === "output") === true;
  if (bytes > vol.largestBytes) {
    [vol.largestBytes, vol.largest] = [bytes, result];
  }
}

function toBreakdown(a: ToolAcc): ToolBreakdown {
  if (a.paired === 0) {
    return { status: "unpaired", first: a.first, calls: a.calls, paired: 0 };
  }
  const failures: ToolFailures =
    a.failures === 0 || !a.firstFailure
      ? { status: "none", count: 0, rate: 0 }
      : { status: "some", count: a.failures, rate: a.failures / a.paired, first: a.firstFailure };
  return {
    status: "paired",
    first: a.first,
    calls: a.calls,
    paired: a.paired,
    failures,
    timing: a.timing,
    output: a.output
  };
}

function peak(best: Peak | undefined, event: Request, value: number | undefined): Peak | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return best;
  }
  if (!best || value > best.value) {
    return { count: (best?.count ?? 0) + 1, value, event };
  }
  best.count += 1;
  return best;
}

export function projectBottlenecks(trace: Trace, cost: TraceCost, pairs = pairToolResults(trace)) {
  const accs = new Map<string | undefined, ToolAcc>();
  let [requests, aggregates] = [0, 0];
  let [usd, input, output, duration]: (Peak | undefined)[] = [undefined, undefined, undefined, undefined];
  for (const e of trace.events) {
    if (e.kind === "tool_call") {
      const { name, $truncated } = e.payload;
      const key = name.trim() && !$truncated?.some((p) => p[0] === "name") ? name : undefined;
      let tool = accs.get(key);
      if (!tool) {
        accs.set(key, (tool = { first: e, calls: 0, paired: 0, failures: 0 }));
      }
      tool.calls += 1;
      const result = pairs.byCall.get(e);
      if (result) {
        recordPair(tool, e, result);
      }
    } else if (e.kind === "request") {
      const price = cost.byOrder[requests + aggregates];
      if (!isWholeRequest(e)) {
        aggregates += 1;
        continue;
      }
      requests += 1;
      const { usage, durationMs } = e.payload;
      usd = peak(usd, e, price?.kind === "priced" ? price.usd : undefined);
      input = peak(input, e, usage?.inputTokens);
      output = peak(output, e, usage?.outputTokens);
      if (usableDurationMs(durationMs)) {
        duration = peak(duration, e, durationMs);
      }
    }
  }
  return {
    tools: new Map([...accs].map(([k, v]) => [k, toBreakdown(v)])),
    unpairedResults: pairs.unpaired.length,
    unpairedFailures: pairs.unpaired.filter((r) => r.payload.isError === true).length,
    requests,
    aggregates,
    version: cost.version,
    peaks: { usd, input, output, duration }
  };
}
