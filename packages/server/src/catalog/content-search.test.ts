import type { Trace } from "@rivus/estela-kernel";
import type { IndexEvent, SessionIndex } from "../index/index.ts";
import type { LiveRow } from "./rows.ts";
import { createNodePlatform } from "@rivus/agent-kit/node";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ev, traceOf } from "../../test/support/helpers.ts";
import { loadSession } from "../sessions/load.ts";
import { homeRedaction } from "../sessions/redaction.ts";
import { ContentSearch } from "./content-search.ts";

vi.mock("../sessions/load.ts", () => ({ loadSession: vi.fn<typeof loadSession>() }));

const home = "/fake-home/fixture";
const emptyTrace = traceOf([], { agent: "fake", capabilities: [], agents: [] });
const rowOf = (i: number, size = 1): LiveRow => ({
  traceId: String(i),
  target: { path: `/log/${i}`, agent: "fake" },
  size,
  mtimeMs: 1,
  lastActiveAt: i,
  revision: 1,
  state: "pending"
});

type Idx = NonNullable<SessionIndex["content"]>;
function setup() {
  const saved: IndexEvent[] = [];
  const index = {
    has: vi.fn<Idx["has"]>(() => false),
    put: vi.fn<Idx["put"]>((_r, evs) => {
      saved.push(...evs);
      return true;
    }),
    search: vi.fn<Idx["search"]>(() => [])
  };
  const content = new ContentSearch(index, createNodePlatform({ home, env: {} }), undefined, homeRedaction(home));
  return { content, index, saved };
}

beforeEach(() => {
  vi.mocked(loadSession).mockReset().mockResolvedValue(emptyTrace);
});

describe("ContentSearch", () => {
  it("batches <= 64 newest-first after discovery, aborts without writing on close, skips oversized/failed, and indexes redacted addressable text", async () => {
    const s1 = setup();
    expect(await s1.content.search("q")).toMatchObject({ hits: [], pending: true });
    s1.content.discovered(new Map(Array.from({ length: 65 }, (_, i) => [String(i), rowOf(i)])));
    expect(loadSession).not.toHaveBeenCalled();
    let res = await s1.content.search("recent");
    expect(res.pending).toBe(true);
    expect(vi.mocked(loadSession).mock.calls[0]?.[0]).toEqual(rowOf(64).target);
    expect(vi.mocked(loadSession).mock.calls.length).toBeLessThanOrEqual(64);
    while (res.pending) {
      res = await s1.content.search("q");
    }
    expect(loadSession).toHaveBeenCalledTimes(65);

    vi.mocked(loadSession).mockClear();
    const [s2, gate] = [setup(), Promise.withResolvers<Trace>()];
    vi.mocked(loadSession).mockReturnValueOnce(gate.promise);
    s2.content.discovered(new Map([["0", rowOf(0)]]));
    const [a, b] = [s2.content.search("a"), s2.content.search("b")];
    expect(loadSession).toHaveBeenCalledTimes(1);
    s2.content.close();
    expect(vi.mocked(loadSession).mock.calls[0]?.[1].signal?.aborted).toBe(true);
    gate.resolve(emptyTrace);
    await Promise.all([a, b]);
    expect(s2.index.put).not.toHaveBeenCalled();
    expect(s2.index.search).not.toHaveBeenCalled();

    vi.mocked(loadSession).mockClear();
    const [s3, limit] = [setup(), 32 * 1024 * 1024];
    s3.content.discovered(
      new Map([rowOf(0), rowOf(1), rowOf(2, limit), rowOf(3, limit + 1)].map((r) => [r.traceId, r]))
    );
    s3.index.has.mockReturnValueOnce(true);
    vi.mocked(loadSession)
      .mockImplementationOnce(async (_t, o) => {
        o.onProgress?.(limit + 1);
        return emptyTrace;
      })
      .mockRejectedValueOnce(new Error("unreadable"));
    let r3 = await s3.content.search("test");
    while (r3.pending) {
      r3 = await s3.content.search("test");
    }
    expect(r3.skipped).toBe(3);
    expect(vi.mocked(loadSession).mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(s3.index.put).not.toHaveBeenCalled();

    const s4 = setup();
    vi.mocked(loadSession).mockResolvedValueOnce({
      ...emptyTrace,
      events: [
        ev("user", "u", 0, { injected: true, text: "ignore" }),
        ev("assistant", "a", 1, { text: "dup" }),
        ev("reasoning", "r", 2, { redacted: true, text: "private" }),
        ev("assistant", "a", 3, { text: "child\nmsg" }, { agentId: "child" }),
        ev("tool_result", "t", 4, { callId: "c", output: { msg: [`${home}/x`], password: "somepass12345" } })
      ]
    });
    s4.content.discovered(new Map([["0", rowOf(0)]]));
    await s4.content.search("child");
    expect(s4.saved).toMatchObject([
      { position: 3, text: "child msg" },
      { position: 4, text: '{"msg":["~/x"],"password":"[redacted]"}' }
    ]);
    expect(JSON.stringify(s4.saved)).not.toContain("private");
  });
});
