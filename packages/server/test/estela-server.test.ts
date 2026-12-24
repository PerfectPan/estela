import { createNodePlatform } from "@rivus/agent-kit/node";
import { loadTranscript } from "@rivus/agent-kit/transcript";
import { CURRENT_TRACE_ID, NAMESPACE, SESSIONS_STATE, type SessionsSignal } from "@rivus/estela-core";
import {
  fold,
  priceTrace,
  projectLanes,
  reconstruct,
  slotEventIds,
  snapshotPricing,
  summaryOf,
  toView
} from "@rivus/estela-kernel";
import { createDevServer } from "devframe/adapters/dev";
import { resolveWsUrl } from "devframe/client";
import { createHostContext } from "devframe/node";
import { createRpcClient } from "devframe/rpc/client";
import { createWsRpcChannel } from "devframe/rpc/transports/ws-client";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as z from "zod/mini";
import { summarizeRow } from "../src/catalog/rows.ts";
import { BASE_PATH, createEstelaServer, type EstelaServerOptions } from "../src/index.ts";
import { loadSession } from "../src/sessions/load.ts";
import { transcriptToTrace } from "../src/sessions/transcript-trace.ts";
import { fixturePath, REPO, tempBag } from "./support/helpers.ts";

const reportSite = join(REPO, "packages/server/test/fixtures/report-site");
const plainPath = fixturePath("claude-code", "plain/session.jsonl");
const compPath = fixturePath("claude-code", "compaction/session.jsonl");
const platform = createNodePlatform();
const bag = tempBag("srv-");

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await bag.clean();
});

const makeCtx = (h: string) => {
  const host = {
    mountStatic: () => {},
    resolveOrigin: () => "http://localhost",
    getStorageDir: () => join(h, ".devframe")
  };
  return createHostContext({ cwd: h, mode: "dev", host, importMetaUrl: import.meta.url });
};
const makeServer = (h: string, extra: Partial<EstelaServerOptions> = {}) => {
  const app = {
    packageName: "@rivus/estela",
    version: "0.0.0-test",
    homepage: "https://example.invalid",
    description: "test",
    clientAssets: reportSite
  };
  const cfg = {
    app,
    platform: createNodePlatform({ home: h, env: {} }),
    catalog: { index: false },
    launch: undefined,
    redacts: true,
    ...extra
  };
  return bag.own(createEstelaServer(cfg));
};

const FIXTURES: Record<string, (string | readonly [string, string])[]> = {
  "claude-code": ["plain", "compaction", "subagent", "unknown-type", "regroup", "prompt-snapshot"].map(
    (n) => `${n}/session.jsonl`
  ),
  codex: ["plain", "token-count", "compaction", "subagent", "unknown", "features"].map((n) => `rollout-${n}.jsonl`),
  grok: ["plain", "compaction", "subagent", "unknown-type"].map((n) => `${n}/updates.jsonl`),
  dsh: ["parent/session.v4.jsonl", "timed/session.v4.jsonl"],
  kimi: ["sessions/wd_demo_111111111111/session_demo-3/agents/main/wire.jsonl"],
  copilot: ["session-state/sess-1/events.jsonl"],
  dim: [["dimcode.sqlite", "s1"]],
  kilo: [["kilo.db", "s1"]],
  "qwen-code": ["projects/demo/chats/sess-1.jsonl"]
};

describe("Estela server factory, RPC, export-report, and fixture parity", () => {
  it("serves launch session over WebSocket RPC and isolates two servers in one process", async () => {
    const home = await bag.dir("ws-");
    const srv = makeServer(home, { launch: { path: plainPath } });
    const devOpts = { host: "127.0.0.1", port: 0, auth: false, openBrowser: false, mcp: false };
    const started = await createDevServer(srv.definition, devOpts);
    const metaUrl = `${started.origin}${BASE_PATH}__connection.json`;
    const wsObj = z.object({
      path: z.optional(z.string()),
      port: z.optional(z.number()),
      host: z.optional(z.string())
    });
    const meta = z.parse(
      z.object({ websocket: z.union([z.number(), z.string(), wsObj]) }),
      await (await fetch(metaUrl)).json()
    );
    const channel = createWsRpcChannel({ url: resolveWsUrl(meta.websocket, metaUrl, new URL(started.origin)) });
    const rpc = createRpcClient<Record<string, (...a: unknown[]) => Promise<unknown>>>({}, { channel });
    const call = (m: string, ...a: unknown[]) => rpc.$call(`${NAMESPACE}:${m}`, ...a);
    try {
      expect(await call("load-trace", { traceId: CURRENT_TRACE_ID })).toMatchObject({ cached: true });
      const view = z.parse(
        z.object({
          trace: z.object({ agent: z.string(), events: z.array(z.object({ id: z.string() })) }),
          revision: z.optional(z.number())
        }),
        await call("get-trace-view", { traceId: CURRENT_TRACE_ID })
      );
      expect(view.trace.agent).toBe("claude-code");
      expect(await call("get-event", { traceId: CURRENT_TRACE_ID, id: view.trace.events[0]!.id })).toMatchObject({
        original: expect.anything()
      });
      const launched = (await srv.openLaunch())!;
      expect(await call("follow-trace", { traceId: launched.traceId })).toMatchObject({ revision: view.revision });
      expect(await call("list-sessions", {})).toMatchObject({ rows: [] });
    } finally {
      channel.close();
      await started.close();
    }

    const [hA, hB] = [await bag.dir("iso-a-"), await bag.dir("iso-b-")];
    await mkdir(join(hA, ".claude/projects/a"), { recursive: true });
    await cp(plainPath, join(hA, ".claude/projects/a/session.jsonl"));
    const [sA, sB] = [makeServer(hA, { launch: { path: plainPath } }), makeServer(hB, { launch: { path: compPath } })];
    const [ctxA, ctxB] = [await makeCtx(hA), await makeCtx(hB)];
    await Promise.all([sA.definition.setup(ctxA, { flags: {} }), sB.definition.setup(ctxB, { flags: {} })]);
    await Promise.all([sA.catalog!.whenIdle(), sB.catalog!.whenIdle()]);
    const [la, lb] = [(await sA.openLaunch())!, (await sB.openLaunch())!];
    const vA = await ctxA.rpc.invokeLocal(`${NAMESPACE}:get-trace-view`, { traceId: CURRENT_TRACE_ID });
    expect(vA.trace.session.id).toBe(la.trace.session.id);
    await expect(ctxA.rpc.invokeLocal(`${NAMESPACE}:get-trace-view`, { traceId: lb.traceId })).rejects.toThrow(
      "unknown trace id"
    );
    expect(
      (await ctxA.scope(NAMESPACE).rpc.sharedState<SessionsSignal>(SESSIONS_STATE)).value().revision
    ).toBeGreaterThan(0);
    expect((await ctxB.scope(NAMESPACE).rpc.sharedState<SessionsSignal>(SESSIONS_STATE)).value()).toEqual({
      revision: 0,
      pending: 0
    });
  });

  it("exports redacted single-file reports with colliding #2 keys, respects reportDir/cwd, avoids collisions, and redacts errors", async () => {
    const [home, pHome] = [await bag.dir("exp-"), homedir()];
    await mkdir(join(home, ".claude/projects/app"), { recursive: true });
    const keys = { [`${home}/sk-aaaaaaaaaaaaaaaa/x.ts`]: 1, [`${home}/sk-bbbbbbbbbbbbbbbb/x.ts`]: 2 };
    const content = [
      { type: "text", text: `Read ${join(home, "secret.md")} and ${join(pHome, ".ssh/id_rsa")}` },
      { type: "tool_use", id: "c1", name: "Read", input: keys }
    ];
    const message = {
      role: "assistant",
      model: "claude-sonnet-4-5-20250929",
      id: "m1",
      stop_reason: "tool_use",
      usage: { input_tokens: 7, output_tokens: 3 },
      content
    };
    const rec = {
      sessionId: "s",
      version: "2.0.0",
      cwd: join(home, "work"),
      type: "assistant",
      uuid: join(home, "ids/call"),
      requestId: "r1",
      timestamp: "2026-02-01T00:00:01.000Z",
      message
    };
    await writeFile(join(home, ".claude/projects/app/session.jsonl"), `${JSON.stringify(rec)}\n`);
    const [reportDir, cwd] = [join(home, "reports"), await bag.dir("exp-cwd-")];
    await mkdir(reportDir);
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    vi.spyOn(console, "log").mockImplementation(() => {});

    let traceId = "";
    const runExport = async (extra: Partial<EstelaServerOptions> = {}) => {
      const s = makeServer(home, extra);
      const ctx = await makeCtx(home);
      await s.definition.setup(ctx, { flags: {} });
      await s.catalog!.whenIdle();
      traceId ||= (await s.catalog!.listSessions()).rows[0]!.traceId;
      return ctx.rpc.invokeLocal(`${NAMESPACE}:export-report`, { traceId, locale: "en" });
    };
    const r1 = await runExport({ reportDir, redacts: false });
    const [dirName] = await readdir(reportDir);
    const html = await readFile(join(reportDir, dirName!, "index.html"), "utf8");
    expect(r1.path).toBe(join("~", "reports", dirName!, "index.html"));
    expect(html).toContain('"args":{"~/[redacted]/x.ts":1,"~/[redacted]/x.ts#2":2}');
    for (const h of [home, pHome]) {
      expect(html).not.toContain(h);
      expect(html).not.toContain(JSON.stringify(h).slice(1, -1));
    }
    expect(await readdir(cwd)).toEqual([]);

    const r2 = await runExport();
    const [cwdDir] = await readdir(cwd);
    expect(r2.path).toBe(join(cwd, cwdDir!, "index.html").replace(pHome, "~"));

    const col = join(home, "col");
    const taken = join(col, `estela-report-${traceId.slice(0, 8)}-20260102-030405`);
    await mkdir(taken, { recursive: true });
    await Promise.all([writeFile(join(taken, "keep.txt"), "keep"), writeFile(`${taken}-2`, "file")]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 2, 3, 4, 5));
    expect((await runExport({ reportDir: col })).path).toBe(join("~", "col", `${basename(taken)}-3`, "index.html"));
    expect(await readFile(join(taken, "keep.txt"), "utf8")).toBe("keep");

    const err = await runExport({ reportDir: join(home, "missing") }).catch((e: unknown) => String(e));
    expect(err).toContain(join("~", "missing", ""));
    expect(err).not.toContain(home);
  });

  it("matches catalog summarizeRow against kernel fold/price across all 23 fixtures and validates view rules", async () => {
    const version = snapshotPricing().version;
    const entries = Object.entries(FIXTURES).flatMap(([agent, list]) =>
      list.map((x) => (typeof x === "string" ? ([agent, x, undefined] as const) : ([agent, x[0], x[1]] as const)))
    );
    expect(entries).toHaveLength(23);
    for (const [agent, rel, sessionId] of entries) {
      const target = { agent, path: fixturePath(agent, rel), ...(sessionId ? { sessionId } : {}) };
      const [loaded, listed] = await Promise.all([
        loadTranscript(platform, target),
        summarizeRow(platform, undefined, target, (t) => t)
      ]);
      if (!loaded.ok || !listed.ok) {
        throw new Error(rel);
      }
      const { cost, ...numbers } = listed.summary;
      const trace = transcriptToTrace(loaded.value);
      expect(numbers, rel).toEqual(summaryOf(fold(trace)));
      const total = priceTrace(trace, snapshotPricing()).total;
      const unpriced = total.requests - total.priced;
      const expCost =
        total.status === "priced"
          ? { status: "priced", prices: version, usd: total.usd, unpriced }
          : { status: "none", prices: version, unpriced };
      expect(cost, rel).toEqual(expCost);
      if (agent === "kilo") {
        expect(numbers.tokensPerSecond).toBe(10 / 3);
      }
      if (agent === "dim") {
        expect(numbers.tokensPerSecond).toBeUndefined();
      }
    }

    const slotsOf = (trace: Awaited<ReturnType<typeof loadSession>>, id: string) => {
      const s = reconstruct(trace, id);
      if (s.completeness === "unavailable") {
        throw new Error(id);
      }
      return s.slots.flatMap((sl) =>
        sl.name === "system" || sl.name === "tools"
          ? [[sl.name, sl.status, sl.status === "unavailable" ? undefined : sl.recordedBy] as const]
          : []
      );
    };
    const comp = await loadSession({ agent: "claude-code", path: compPath }, { platform });
    const reqs = comp.events.filter((e) => e.kind === "request");
    const cmp = comp.events.find((e) => e.kind === "compaction")!;
    const afterCmp = reconstruct(comp, reqs.find((e) => e.seq > cmp.seq)!.id);
    if (afterCmp.completeness === "unavailable") {
      throw new Error("expected reconstruct");
    }
    expect(slotEventIds(afterCmp.slots.find((s) => s.name === "summary")!)).toEqual([cmp.id, "c-sum"]);
    expect(afterCmp.removedIds).toEqual(["c-u1", reqs[0]!.id, "c-a1"]);
    expect(afterCmp.visibleIds).not.toContain("c-side");
    const [main] = projectLanes(comp);
    expect(main?.status === "available" && main.requests.map((r) => r.inputTokens)).toEqual([100, 40]);

    const snap = await loadSession(
      { agent: "claude-code", path: fixturePath("claude-code", "prompt-snapshot/session.jsonl") },
      { platform }
    );
    expect(slotsOf(snap, "request:req-p2")).toEqual([
      ["system", "present", "p-s2"],
      ["tools", "present", "p-s2"]
    ]);
    expect(slotsOf(snap, "request:req-w1")).toEqual([
      ["system", "present", "w-s1"],
      ["tools", "unavailable", undefined]
    ]);
    const view = toView(snap, { maxString: 256 });
    for (const e of snap.events) {
      expect(reconstruct(view, e.id), e.id).toEqual(reconstruct(snap, e.id));
    }
    expect(view.events.find((e) => e.id === "p-s2")?.payload.systemPromptSameAs).toBe("p-s1");

    const codex = await loadSession({ path: fixturePath("codex", "rollout-plain.jsonl") }, { platform });
    expect(slotsOf(codex, codex.events.find((e) => e.kind === "request")!.id)).toEqual([
      ["system", "present", undefined],
      ["tools", "unavailable", undefined]
    ]);
    const bare = await loadSession({ path: fixturePath("codex", "rollout-token-count.jsonl") }, { platform });
    expect(slotsOf(bare, bare.events.find((e) => e.kind === "request")!.id)).toEqual([
      ["system", "unavailable", undefined],
      ["tools", "unavailable", undefined]
    ]);
  });
});
