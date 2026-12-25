import { createHash } from "node:crypto";
import { appendFile, cp, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPORT_DATA_PLACEHOLDER, REPORT_ELEMENT_ID } from "@rivus/estela-core";
import { VIEW_BUDGET_BYTES } from "@rivus/estela-kernel";
import { createEstelaCore } from "@rivus/estela-server/core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as z from "zod/mini";
import {
  decodeEventDetail,
  decodeTraceView,
  decodeTraceViewOrDelta,
  encodedEventDetailSchema,
  encodedTraceViewSchema,
  isTraceViewAppend,
  isTraceViewResult
} from "../src/contract/view-codec.ts";
import { createSessionRegistry } from "../src/host/sessions.ts";
import { createWorkerPluginStore, type WorkerPluginStore } from "../src/host/worker/store-proxy.ts";
import * as H from "./host-harness.ts";
import { seedLargeSession } from "./seed-session.mjs";

const temps = H.createTempDirs();
const stores: WorkerPluginStore[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(stores.splice(0).map((s) => s.dispose()));
  await temps.cleanup();
});

describe("dsh plugin worker store", () => {
  it("spawns lazily, loads 2 MB zstd off-thread, reloads originals, and terminates on dispose", async () => {
    const root = await temps.make("dsh-worker-large-");
    const seeded = seedLargeSession({ home: root, cwd: join(root, "workspace"), targetBytes: 2 * 1024 * 1024 });
    const { workerStore, call, traceId } = await H.setupWorkerChannel(H.hostEntryUrl, seeded.logPath, root, stores);
    expect(workerStore.isRunning()).toBe(false);
    const viewVal = H.unwrapOk(await call("trace/view", { traceId }));
    expect([workerStore.isRunning(), z.safeParse(encodedTraceViewSchema, viewVal).success]).toEqual([true, true]);
    const view = await decodeTraceView(viewVal);
    expect(view.trace.events.length).toBeGreaterThan(500);
    expect((await H.eventOf(call, traceId, view.trace.events[0]!.id)).originalStatus).toBe("available");
    await workerStore.dispose();
    expect(workerStore.isRunning()).toBe(false);
  });

  it("evicts 3-slot cache, catches post-eviction mutation, and redacts mount-time home", async () => {
    const home = await temps.make("dsh-worker-evict-", "secret-worker-home");
    const files = Array.from({ length: 4 }, (_, i) => join(home, `s-${i}/session.v4.jsonl`));
    await H.writeFiles(
      Object.fromEntries(
        files.map((f, i) => [f, H.dshSession(`w-${i}`, [`read ${home}/f${i}.txt sk-abcdefghijklmnop`], home)])
      )
    );
    await H.withMounted(H.statFiles(files), { workerEntry: H.hostEntryUrl, workerHome: home }, async (h) => {
      const ids: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const traceId = await H.openId(h.call, String(i));
        ids.push(traceId);
        const text = await H.firstUserText(H.unwrapOk(await h.call("trace/view", { traceId })));
        expect(text.includes(home) || text.includes("sk-abcdefghijklmnop")).toBe(false);
      }
      await H.writeFiles({ [files[0]!]: H.dshSession("w-0", ["rewritten"], home) });
      await H.bumpMtime(files[0]!, 5000);
      H.expectErr(await h.call("trace/view", { traceId: ids[0]! }), "estela/stale");
    });
  });

  it("runs built dist/host.mjs worker for high-entropy budgets, gzip events, zstd reports, and redacted reports under ESTELA_REDACT=0", async () => {
    const home = await temps.make("dsh-worker-built-", "secret-home-dir");
    const [reportFile, entropyFile, zstdFile] = [
      "session.v4.jsonl",
      "entropy/session.v4.jsonl",
      "zstd/session.v4.jsonl.zstd"
    ].map((r) => join(home, r)) as [string, string, string];
    await mkdir(dirname(zstdFile), { recursive: true });
    await Promise.all([
      H.writeFiles({
        [reportFile]: H.dshSession("w-report", [`secret ${home}/notes.txt token sk-abcdefghijklmnop`], home),
        [entropyFile]: H.dshSession("w-entropy", [H.highEntropyAscii(256 * 1024), "a".repeat(64 * 1024)], home)
      }),
      cp(H.zstdFixture, zstdFile)
    ]);

    vi.stubEnv("ESTELA_REDACT", "0");
    await H.withMounted(
      H.statFiles({ report: reportFile, entropy: entropyFile, zstd: zstdFile }),
      { workerEntry: H.builtHostUrl, workerHome: home },
      async (h) => {
        const repId = await H.openId(h.call, "report");
        expect(await H.firstUserText(H.unwrapOk(await h.call("trace/view", { traceId: repId })))).toContain(home);

        const payload = await H.reportOf(h.call, repId, "en");
        expect([
          payload.filename,
          [REPORT_DATA_PLACEHOLDER, home, "sk-abcdefghijklmnop"].some((b) => payload.html.includes(b)),
          payload.html.includes("~/notes.txt") &&
            payload.html.includes(`<script type="application/json" id="${REPORT_ELEMENT_ID}">`)
        ]).toEqual(["estela-report-w-report.html", false, true]);
        const script = /<script type="module">([\s\S]+)<\/script>/.exec(payload.html)?.[1];
        expect(payload.html).toContain(
          `script-src 'sha256-${createHash("sha256").update(script!, "utf8").digest("base64")}'`
        );

        const entId = await H.openId(h.call, "entropy");
        const entView = H.unwrapOk(await h.call("trace/view", { traceId: entId }));
        expect(Buffer.byteLength(JSON.stringify(entView), "utf8")).toBeLessThanOrEqual(VIEW_BUDGET_BYTES);
        const decoded = await decodeTraceView(entView);
        const bigEv = H.unwrapOk(await h.call("trace/event", { traceId: entId, id: decoded.trace.events[1]!.id }));
        expect([
          z.safeParse(encodedEventDetailSchema, bigEv).success,
          (await decodeEventDetail(bigEv)).originalStatus
        ]).toEqual([true, "available"]);
        H.unwrapOk(await h.call("trace/report", { traceId: await H.openId(h.call, "zstd") }));
      }
    );
  });

  it("serves append deltas, falls back on rewrite, rotates on subagent edits, and recovers from worker faults", async () => {
    const root = await temps.make("dsh-worker-delta-");
    const [file, subFile, crashScript] = ["session.v4.jsonl", "sub/session.v4.jsonl", "faulty-worker.mjs"].map((r) =>
      join(root, r)
    ) as [string, string, string];
    await H.writeFiles({
      [file]: H.dshSession("s-delta", ["turn one"], root),
      [subFile]: H.dshSession("child", ["sub one"], root),
      [crashScript]: `import { parentPort } from 'node:worker_threads'\nparentPort.on('message', m => {\n  if (m.traceId === 'crash') { process.exit(2) }\n  if (m.traceId === 'malformed') { parentPort.postMessage({ type: 'bogus', reqId: m.reqId }); return }\n  parentPort.postMessage({ type: 'has-cache-ok', reqId: m.reqId, cached: true, cachedKeys: ['k'] })\n})\n`
    });
    const { call, traceId: id1 } = await H.setupWorkerChannel(H.hostEntryUrl, file, root, stores);
    const viewOrDelta = async (traceId: string, sinceTraceId?: string) =>
      decodeTraceViewOrDelta(
        H.unwrapOk(await call("trace/view", sinceTraceId ? { traceId, sinceTraceId } : { traceId }))
      );
    expect(isTraceViewResult(await viewOrDelta(id1))).toBe(true);

    await appendFile(file, `${H.dshUserLine(2, "turn two", "u-2")}\n`);
    await H.bumpMtime(file, 5000);
    const id2 = await H.openId(call);
    const delta = await viewOrDelta(id2, id1);
    expect(isTraceViewAppend(delta)).toBe(true);
    if (isTraceViewAppend(delta)) {
      expect(delta.events.map((e) => e.payload)).toEqual([{ text: "turn two" }]);
    }

    await H.writeFiles({ [file]: H.dshSession("s-delta", ["rewritten one", "turn two"], root) });
    await H.bumpMtime(file, 10_000);
    expect(isTraceViewResult(await viewOrDelta(await H.openId(call), id2))).toBe(true);

    const core = createEstelaCore({ redacts: true });
    const registry = createSessionRegistry({
      persistence: H.statFiles({ p: file }),
      fs: core.platform.fs,
      store: core.store,
      redact: core.redact
    });
    const baseOpen = await registry.open("p");
    expect(baseOpen.ok).toBe(true);
    if (baseOpen.ok) {
      const issued = registry.resolve(baseOpen.traceId)!;
      registry.rememberSourceFiles({ ...issued, expect: issued.expect!, sessionId: "p" }, [file, subFile]);
      const s1 = await registry.open("p");
      await H.writeFiles({ [subFile]: H.dshSession("child", ["sub one", "sub two"], root) });
      await H.bumpMtime(subFile, 5000);
      const s2 = await registry.open("p");
      expect(s1.ok && s2.ok && s1.traceId !== s2.traceId).toBe(true);
    }

    const faulty = createWorkerPluginStore({
      entryUrl: pathToFileURL(crashScript),
      redacts: true,
      resolve: (id) => ({ key: id, target: { path: join(root, `${id}.jsonl`) } })
    });
    stores.push(faulty);
    for (const id of ["crash", "malformed"]) {
      await expect(faulty.loadView(id)).rejects.toThrow("the session could not be read");
      expect(faulty.isRunning()).toBe(false);
    }

    await expect(
      H.withMounted(
        H.statFiles({ r: file }),
        { workerEntry: H.hostEntryUrl, workerHome: root },
        async (h) => void H.unwrapOk(await h.call("trace/view", { traceId: await H.openId(h.call, "r") })),
        () => {
          throw new Error("dsh unregister error");
        }
      )
    ).resolves.toBeUndefined();
  });
});
