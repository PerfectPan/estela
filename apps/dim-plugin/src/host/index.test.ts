import { homedir } from "node:os";
import process from "node:process";
import { REPORT_DATA_PLACEHOLDER } from "@rivus/estela-core";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  createSessionPart,
  type DimMethodCall,
  type DimMethodDecl,
  type DimMethodReply,
  type DimReadSegment,
  type DimSessionMethods,
  type DimStoredBranch,
  type DimTimelineStore
} from "./index.ts";
import type { DimBranchEvent } from "./translate.ts";

const originalRedactEnv = process.env.ESTELA_REDACT;
afterEach(() => {
  if (originalRedactEnv === undefined) {
    delete process.env.ESTELA_REDACT;
  } else {
    process.env.ESTELA_REDACT = originalRedactEnv;
  }
});

const mockEvents = (count: number, extra: DimBranchEvent[] = []): DimBranchEvent[] => [
  ...Array.from({ length: count }, (_, i) => ({
    id: `ev-${i + 1}`,
    sequence: BigInt(i + 1),
    create_at: BigInt(1000 + i),
    type: "input",
    name: "message",
    data: { user: { content: [{ type: "text", text: `msg ${i + 1}` }] } }
  })),
  ...extra
];

async function setupHost(opts: {
  events?: DimBranchEvent[];
  head?: number | bigint;
  branches?: DimStoredBranch[];
  throwOnBranches?: Error;
  throwOnQuery?: Error;
  pageSize?: number;
  cwd?: string;
  readReportShell?: () => Promise<string>;
}) {
  const events = opts.events ?? [];
  const pageSize = opts.pageSize ?? 256;
  const seenSegments: DimReadSegment[][] = [];
  let ns = "";
  let decls: DimMethodDecl[] = [];
  let handler: ((call: DimMethodCall) => DimMethodReply | Promise<DimMethodReply>) | undefined;
  const timelineStore: DimTimelineStore = {
    head: async () => opts.head ?? BigInt(events.length),
    branches: opts.throwOnBranches
      ? async () => {
          throw opts.throwOnBranches!;
        }
      : opts.branches
        ? async () => opts.branches!
        : undefined,
    sessionConfig: async () => ({ cwd: opts.cwd ?? "/workspace/proj" }),
    query: async (req) => {
      if (opts.throwOnQuery) {
        throw opts.throwOnQuery;
      }
      seenSegments.push(req.scope.segments);
      const start = req.page.after ? Number(req.page.after.keys[0]) : 0;
      const slice = events.slice(start, start + pageSize);
      const nextIndex = start + slice.length;
      return {
        result: {
          kind: "events",
          events: slice.map((event, idx) => ({
            group: [],
            position: { branch_id: req.scope.key.branchId, sequence: BigInt(start + idx + 1) },
            event
          }))
        },
        next: nextIndex < events.length ? { binding: "pos", keys: [nextIndex] } : null
      };
    }
  };
  const sessionMethods: DimSessionMethods = {
    register: async (n, d, fn) => {
      ns = n;
      decls = d;
      handler = fn;
    }
  };
  const ctx = {
    use: (name: string) => (name === "timelineStore" ? timelineStore : sessionMethods)
  } as unknown as Parameters<ReturnType<typeof createSessionPart>["apply"]>[0];
  await createSessionPart({ readReportShell: opts.readReportShell }).apply(ctx, undefined);
  const call = (method: string, params: Record<string, unknown>) =>
    handler!({ callId: "c1", method, params: params as DimMethodCall["params"] });
  return { ns, decls, call, seenSegments };
}

describe("createSessionPart", () => {
  it("registers methods and returns explicit errors for empty, invalid, and unknown calls", async () => {
    const host = await setupHost({ events: [], head: 0n });
    expect(host.ns).toBe("session.estela");
    expect(host.decls.map((d) => d.name)).toEqual([
      "session.estela.view",
      "session.estela.event",
      "session.estela.report"
    ]);
    expect(await host.call("session.estela.view", { sessionId: "s1" })).toEqual({
      code: "estela/no-log",
      message: "this session has no timeline events yet"
    });
    expect(((await host.call("session.estela.view", { sessionId: "" })) as { code: string }).code).toBe(
      "estela/invalid-params"
    );
    expect(((await host.call("session.estela.bogus", {})) as { code: string }).code).toBe("estela/unknown-method");
  });

  it("paginates queries, redacts live tokens/home, hits unchanged cache, and returns event originals", async () => {
    const secret = `sk-${"a".repeat(32)}`;
    const host = await setupHost({
      events: mockEvents(3, [
        {
          id: "ev-secret",
          sequence: 4n,
          create_at: 2000n,
          type: "input",
          name: "message",
          data: { user: { content: `${homedir()}/secret ${secret}` } }
        }
      ]),
      pageSize: 2
    });
    const viewReply = await host.call("session.estela.view", { sessionId: "s1", branchId: "main" });
    const view = (viewReply as { kind: "value"; value: Record<string, unknown> }).value;
    const traceId = String(view.traceId);
    expect(traceId).toMatch(/^[0-9a-f]{24}$/);
    expect(view).toMatchObject({ kind: "full", revision: 4 });
    expect(JSON.stringify(view)).not.toContain(secret);
    expect(JSON.stringify(view)).not.toContain(`${homedir()}/secret`);
    expect(
      await host.call("session.estela.view", { sessionId: "s1", branchId: "main", sinceTraceId: traceId })
    ).toEqual({ kind: "value", value: { unchanged: true, traceId } });

    const detail = (
      (await host.call("session.estela.event", { sessionId: "s1", traceId, id: "ev-secret" })) as {
        kind: "value";
        value: Record<string, unknown>;
      }
    ).value;
    expect(detail.originalStatus).toBe("available");
    expect(JSON.stringify(detail.original)).not.toContain(secret);
  });

  it("always redacts report under ESTELA_REDACT=0, caches report shell, and rejects unknown trace", async () => {
    process.env.ESTELA_REDACT = "0";
    const secret = "sk-ant-api03-dimreportsecret1234567890abcd";
    const home = homedir();
    let shellReads = 0;
    const host = await setupHost({
      events: [
        {
          id: "ev-1",
          sequence: 1n,
          create_at: 1000n,
          type: "input",
          name: "message",
          data: { user: { content: `read ${home}/secret.txt with ${secret}` } }
        }
      ],
      cwd: `${home}/project`,
      readReportShell: async () => {
        shellReads += 1;
        return `<!doctype html><html><body>${REPORT_DATA_PLACEHOLDER}</body></html>`;
      }
    });
    const viewReply = await host.call("session.estela.view", { sessionId: "s-rep" });
    const traceId = String((viewReply as { kind: "value"; value: Record<string, unknown> }).value.traceId);
    expect(JSON.stringify(viewReply)).toContain(secret);

    const rep = (
      (await host.call("session.estela.report", { sessionId: "s-rep", traceId, locale: "en" })) as {
        kind: "value";
        value: Record<string, unknown>;
      }
    ).value;
    expect(rep).toMatchObject({ filename: "estela-report-s-rep.html", truncated: false, events: 1, total: 1 });
    expect(String(rep.html)).not.toContain(secret);
    expect(String(rep.html)).not.toContain(`${home}/secret.txt`);
    expect(String(rep.html)).not.toContain(`${home}/project`);
    await host.call("session.estela.report", { sessionId: "s-rep", traceId, locale: "zh-CN" });
    expect(shellReads).toBe(1);
    expect(await host.call("session.estela.report", { sessionId: "s-rep", traceId: "missing" })).toEqual({
      code: "estela/unknown-trace",
      message: "unknown trace snapshot; reload the view"
    });
  });

  it("resolves multi-hop forks, omits empty head=0 fork segments, guards cycles, and propagates branch errors", async () => {
    const chain: DimStoredBranch[] = [
      { info: { id: "main" } },
      { info: { id: "b1", parent: "main", branch_point: 1 } },
      { info: { id: "b2", parent: "b1", branch_point: 1 } }
    ];
    const multi = await setupHost({ events: mockEvents(3), head: 1, branches: chain });
    const reply = await multi.call("session.estela.view", { sessionId: "s-fork", branchId: "b2" });
    expect(multi.seenSegments[0]).toEqual([
      { branchId: "main", from: 1, through: 1, storedThrough: 1, tail: [] },
      { branchId: "b1", from: 1, through: 1, storedThrough: 1, tail: [] },
      { branchId: "b2", from: 1, through: 1, storedThrough: 1, tail: [] }
    ]);
    expect((reply as { kind: "value"; value: { trace: { events: unknown[] } } }).value.trace.events).toHaveLength(3);

    const freshFork = await setupHost({
      events: mockEvents(1),
      head: 0,
      branches: [{ info: { id: "main" } }, { info: { id: "fork", parent: "main", branch_point: 6 } }]
    });
    await freshFork.call("session.estela.view", { sessionId: "s-fresh", branchId: "fork" });
    expect(freshFork.seenSegments[0]).toEqual([{ branchId: "main", from: 1, through: 6, storedThrough: 6, tail: [] }]);

    const cyclic = await setupHost({
      events: mockEvents(1),
      head: 1,
      branches: [
        { info: { id: "a", parent: "b", branch_point: 2 } },
        { info: { id: "b", parent: "a", branch_point: 3 } }
      ]
    });
    await cyclic.call("session.estela.view", { sessionId: "s-cyc", branchId: "b" });
    expect(cyclic.seenSegments[0]).toEqual([
      { branchId: "a", from: 1, through: 3, storedThrough: 3, tail: [] },
      { branchId: "b", from: 1, through: 1, storedThrough: 1, tail: [] }
    ]);

    const branchErr = await setupHost({
      events: mockEvents(1),
      throwOnBranches: new Error(`branches failed at ${homedir()}/db`)
    });
    const failed = await branchErr.call("session.estela.view", { sessionId: "s-err" });
    expect("code" in failed && failed.code).toBe("estela/failed");
    expect("message" in failed && failed.message).not.toContain(homedir());
  });

  it("enforces 4-entry LRU cache with unchanged refresh, recovery, and session/branch scoping", async () => {
    const host = await setupHost({ events: mockEvents(1) });
    const ids: string[] = [];
    for (let i = 1; i <= 4; i += 1) {
      ids.push(
        String(
          (
            (await host.call("session.estela.view", { sessionId: `s-${i}` })) as {
              kind: "value";
              value: Record<string, unknown>;
            }
          ).value.traceId
        )
      );
    }
    expect(await host.call("session.estela.view", { sessionId: "s-1", sinceTraceId: ids[0] })).toEqual({
      kind: "value",
      value: { unchanged: true, traceId: ids[0] }
    });
    const fifthId = String(
      (
        (await host.call("session.estela.view", { sessionId: "s-5" })) as {
          kind: "value";
          value: Record<string, unknown>;
        }
      ).value.traceId
    );

    expect("kind" in (await host.call("session.estela.event", { sessionId: "s-1", traceId: ids[0], id: "ev-1" }))).toBe(
      true
    );
    expect("code" in (await host.call("session.estela.event", { sessionId: "s-2", traceId: ids[1], id: "ev-1" }))).toBe(
      true
    );
    expect(
      (
        (await host.call("session.estela.view", { sessionId: "s-2", sinceTraceId: ids[1] })) as {
          kind: "value";
          value: Record<string, unknown>;
        }
      ).value
    ).toMatchObject({ kind: "full" });
    expect(
      (
        (await host.call("session.estela.event", { sessionId: "s-other", traceId: fifthId, id: "ev-1" })) as {
          code: string;
        }
      ).code
    ).toBe("estela/unknown-trace");
    expect(
      (
        (await host.call("session.estela.event", {
          sessionId: "s-5",
          branchId: "other",
          traceId: fifthId,
          id: "ev-1"
        })) as { code: string }
      ).code
    ).toBe("estela/unknown-trace");
    expect(
      (
        (await host.call("session.estela.event", { sessionId: "s-5", traceId: fifthId, id: "nope" })) as {
          code: string;
        }
      ).code
    ).toBe("estela/not-found");
  });
});
