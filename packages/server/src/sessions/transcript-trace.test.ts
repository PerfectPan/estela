import type { Transcript } from "@rivus/agent-kit/transcript";
import { describe, expect, it } from "vite-plus/test";
import { transcriptToTrace } from "./transcript-trace.ts";

const SRC = { file: "session.jsonl", offset: 0, length: 1, line: 1 };
const base = (over: Partial<Transcript> = {}): Transcript => ({
  agent: "fake",
  session: { id: "s1" },
  capabilities: [],
  agents: [{ id: "main" }],
  events: [
    { id: "e1", seq: 0, ts: 1, kind: "user", payload: { text: "hi" }, source: SRC },
    { id: "e2", seq: 1, ts: 1, kind: "assistant", payload: { text: "hello" }, source: SRC }
  ],
  skipped: [],
  ...over
});

describe("transcriptToTrace", () => {
  it("normalizes sentinel ts=1 to 0 in all-1 and mixed transcripts and clears sentinel session bounds", () => {
    expect(transcriptToTrace(base()).events.map((e) => e.ts)).toEqual([0, 0]);
    const mixed = transcriptToTrace(
      base({
        session: { id: "s1", startedAt: 1, endedAt: 1_798_546_797_000 },
        events: [
          { id: "e1", seq: 0, ts: 1, kind: "user", payload: { text: "hi" }, source: SRC },
          { id: "e2", seq: 1, ts: 1_798_546_797_000, kind: "assistant", payload: { text: "hello" }, source: SRC }
        ]
      })
    );
    expect(mixed.events.map((e) => e.ts)).toEqual([0, 1_798_546_797_000]);
    expect(mixed.session).toEqual({ id: "s1", endedAt: 1_798_546_797_000 });
  });

  it("leaves real timestamps untouched and handles empty transcripts", () => {
    expect(transcriptToTrace(base({ session: { id: "s1", startedAt: 100 } })).session.startedAt).toBe(100);
    expect(
      transcriptToTrace(
        base({
          events: [
            { id: "e1", seq: 0, ts: 1_798_546_797_000, kind: "user", payload: { text: "hi" }, source: SRC },
            { id: "e2", seq: 1, ts: 1_798_546_798_000, kind: "assistant", payload: { text: "hello" }, source: SRC }
          ]
        })
      ).events.map((e) => e.ts)
    ).toEqual([1_798_546_797_000, 1_798_546_798_000]);
    expect(transcriptToTrace(base({ events: [] })).events).toEqual([]);
  });
});
