import type { Page } from "@playwright/test";
import type { Server } from "../cli-process.ts";
import type { E2eContext } from "./global-setup.ts";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { test as base, expect } from "@playwright/test";
import * as z from "zod/mini";
import { openedUrls, smokeEnv, start, waitFor } from "../cli-process.ts";
import { CONTEXT_ENV } from "./global-setup.ts";

export { expect };

const exec = promisify(execFile);
const READY = /Ready: (http:\/\/localhost:\d+\/__estela\/)(?:#\/s\/([0-9a-f]+))?/;
const [str, num] = [z.string(), z.number()];
const counts = z.object({ "claude-code": num, codex: num, grok: num });
const homeShape = { home: str, claudePlain: str, claudeRising: str, claudeHomeCwd: str, claudeSnapshot: str, counts };
const homes = z.object({ main: z.object(homeShape), noCodex: z.object(homeShape) });
const ctxSchema = z.object({ repo: str, root: str, fakeBin: str, node: str, bin: str, homes });

type LaunchOpts = { args?: string[]; home?: string; env?: Record<string, string>; waitOpened?: boolean };
type LaunchFn = (opts?: LaunchOpts) => Promise<{ base: string; traceId?: string; opened: () => string[]; cwd: string }>;

export const ctx = (() => {
  const raw = process.env[CONTEXT_ENV];
  if (!raw) {
    throw new Error(`${CONTEXT_ENV} is not set; run through playwright.config.ts`);
  }
  return z.parse(ctxSchema, JSON.parse(raw)) as E2eContext;
})();
let runs = 0;

export const test = base.extend<{ launch: LaunchFn; consoleErrors: string[] }>({
  consoleErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on("console", (m) => {
        if (m.type() === "error") {
          errors.push(`console: ${m.text()}`);
        }
      });
      context.on("weberror", (e) => errors.push(`page error: ${e.error().message}`));
      await use(errors);
      expect(errors, "console errors").toEqual([]);
    },
    { auto: true }
  ],
  // eslint-disable-next-line no-empty-pattern -- Playwright reads fixture dependencies from the destructuring pattern.
  launch: async ({}, use) => {
    const servers: Server[] = [];
    await use(async (opts = {}) => {
      const cwd = await mkdtemp(join(ctx.root, `run-${++runs}-`));
      const cache = join(cwd, "cache");
      await mkdir(cache, { recursive: true });
      const openLog = join(cwd, "opened.log");
      const where = { home: opts.home ?? ctx.homes.main.home, cache, fakeBin: ctx.fakeBin, node: ctx.node };
      const argv = [ctx.bin, ...(opts.args ?? []), "--port", "0"];
      const s = start(ctx.node, argv, { cwd, env: smokeEnv(where, openLog, opts.env) });
      servers.push(s);
      const ready = () => READY.exec(s.output().stdout);
      const ok = () => ready() !== null && (!opts.waitOpened || openedUrls(openLog).length > 0);
      await waitFor("Ready line", ok, 30_000).catch((e: Error) => {
        throw new Error(`${e.message}\nstdout:\n${s.output().stdout}\nstderr:\n${s.output().stderr}`);
      });
      const m = ready()!;
      return { base: m[1]!, traceId: m[2], opened: () => openedUrls(openLog), cwd };
    });
    for (const s of servers) {
      await s.stop();
    }
  }
});

export async function openWorkspace(page: Page, launch: LaunchFn, path: string, opts?: LaunchOpts) {
  const s = await launch({ ...opts, args: [path, "--no-auth", "--no-open"] });
  await page.goto(`${s.base}#/s/${s.traceId}`);
  await expect(page.getByTestId("ledger")).toBeVisible();
  return s;
}

export const activePanel = (page: Page) => page.locator("[role=tabpanel]:not([hidden])");
export const selectRequest = (page: Page, input = "600 in") =>
  page.locator("[role=option]").filter({ hasText: "REQUEST" }).filter({ hasText: input }).click();

export async function openModelSaw(page: Page, input = "600 in") {
  await selectRequest(page, input);
  await page.getByRole("tab", { name: "Model saw" }).click();
  const saw = page.getByTestId("model-saw");
  await expect(saw).toBeVisible();
  return saw;
}

export async function assertS7AfterCompaction(page: Page) {
  const saw = await openModelSaw(page);
  await expect(page.getByTestId("inspector").locator("h2")).toHaveText("Request #12");
  for (const s of ["system", "tools"]) {
    await expect(saw.locator(`[data-slot=${s}]`)).toHaveAttribute("data-status", "unavailable");
    await expect(saw.locator(`[data-slot=${s}] .hatched`)).toHaveCount(1);
  }
  for (const s of ["summary", "messages", "currentTurn"]) {
    await expect(saw.locator(`[data-slot=${s}]`)).toHaveAttribute("data-status", "present");
  }
  const counts = saw.getByTestId("recorded-counts");
  await expect(counts.locator('[data-from="request.inputTokens"]')).toHaveAttribute("data-tokens", "600");
  await expect(counts.locator('[data-from="compaction.postTokens"]')).toHaveAttribute("data-tokens", "400");
  await expect(saw.getByTestId("dropped").locator("li")).not.toHaveCount(0);
}

export async function assertCdS1AcrossCompaction(page: Page) {
  await openModelSaw(page);
  const dropped = Number((await page.getByTestId("dropped-count").innerText()).replace(/\D/g, ""));
  expect(dropped).toBeGreaterThan(0);
  await page.getByTestId("open-compare").click();
  const c = page.getByTestId("context-compare");
  await expect(c.getByTestId("compare-tokens")).toContainText("3k → 600");
  await expect(c.getByTestId("compare-compaction")).toContainText("3.5k → 400");
  await expect(c.getByTestId("compare-compacted")).toHaveAttribute("data-count", String(dropped));
  await expect(c.getByTestId("compare-entered")).toContainText("Summary of the earlier conversation.");
  for (const s of ["system", "tools"]) {
    await expect(c.locator(`[data-slot=${s}]`)).toHaveAttribute("data-change", "unavailable");
  }
  await expect(c.locator("[data-slot=summary]")).toHaveAttribute("data-change", "changed");
}

export async function buildReportFile(session: string, outDir: string, extra?: Record<string, string>) {
  const cache = join(ctx.root, "build-cache");
  const where = { home: ctx.homes.main.home, cache, fakeBin: ctx.fakeBin, node: ctx.node };
  const env = smokeEnv(where, join(ctx.root, "build-open.log"), extra);
  await exec(ctx.node, [ctx.bin, "build", session, "--out-dir", outDir], { cwd: ctx.root, env });
  return join(outDir, "index.html");
}

export function trackNetwork(page: Page, all = false): string[] {
  const seen: string[] = [];
  page.on("websocket", (s) => seen.push(s.url()));
  page.on("request", (r) => {
    if (all || r.url().startsWith("http")) {
      seen.push(r.url());
    }
  });
  return seen;
}

export async function writeTranscriptFixture(
  file: string,
  meta: { id: string; title?: string; cwd?: string; capabilities: readonly string[]; agents: readonly unknown[] },
  rows: readonly Record<string, unknown>[]
) {
  const { capabilities, agents, ...session } = meta;
  const src = (seq: number) => ({ file: "synthetic", offset: seq, length: 1, line: seq + 1 });
  const events = rows.map((e, seq) => ({ ts: 1000 * (seq + 1), ...e, seq, source: src(seq) }));
  const doc = { schema: "estela", agent: "claude-code", session, capabilities, agents, events, skipped: [] };
  await writeFile(file, JSON.stringify(doc));
}

/** Canonical cost trace: 2 Sonnet 4.5 + 1 unpriced `claude-test` + 1 Haiku 4.5 subagent ($0.0768; 1/4 unpriced). */
export async function writeCostTrace(file: string) {
  const sonnet = "claude-sonnet-4-5-20250929";
  const u1 = { inputTokens: 26_200, cacheReadTokens: 20_000, cacheWriteTokens: 5000, outputTokens: 800 };
  const u2 = { inputTokens: 27_300, cacheReadTokens: 26_000, cacheWriteTokens: 1000, outputTokens: 1200 };
  const [uh, ut] = [
    { inputTokens: 4000, outputTokens: 400 },
    { inputTokens: 500, outputTokens: 50 }
  ];
  const t0 = Date.UTC(2026, 0, 1);
  const evs: Record<string, unknown>[] = [];
  const put = (id: string, kind: string, payload: Record<string, unknown>, extra?: Record<string, unknown>) =>
    evs.push({ id, kind, ...extra, payload, ts: t0 + 7000 * evs.length });
  const turn = (n: string, prompt: string, model: string, usage: Record<string, number>, reply: string) => {
    put(`u${n}`, "user", { text: prompt });
    put(`r${n}`, "request", { model, usage }, { requestId: `q${n}` });
    put(`a${n}`, "assistant", { text: reply }, { requestId: `q${n}` });
  };
  turn("1", "Find why export is slow", sonnet, u1, "Checking.");
  put("spawn", "tool_call", { callId: "spawn", name: "Task", args: {} }, { requestId: "q1" });
  put("r-sub", "request", { model: "claude-haiku-4-5", usage: uh }, { agentId: "sub", requestId: "qs" });
  put("a-sub", "assistant", { text: "Reads twice." }, { agentId: "sub", requestId: "qs" });
  put("result", "tool_result", { callId: "spawn", output: "Reads twice." });
  turn("2", "Fix it", sonnet, u2, "Fixed.");
  turn("3", "Summarize", "claude-test", ut, "Done.");
  const agents = [{ id: "main" }, { id: "sub", parentId: "main", spawnEventId: "spawn", title: "Explorer" }];
  const meta = {
    id: "cost-demo",
    title: "Export speed",
    cwd: "/work/app",
    capabilities: ["requests", "usage", "subagents"],
    agents
  };
  await writeTranscriptFixture(file, meta, evs);
}

export async function generateTrace(dir: string, events: number): Promise<string> {
  const args = [join(ctx.repo, "scripts/generate-trace.mjs"), "--events", String(events), "--out", dir];
  return (await exec(process.execPath, args)).stdout.split("\n")[0]!;
}

export async function generateCodex(dir: string, bytes: number) {
  const args = [join(ctx.repo, "packages/server/test/support/large-session.ts"), dir, String(bytes)];
  const { stdout } = await exec(process.execPath, args, { maxBuffer: 1024 * 1024 });
  return z.parse(z.object({ path: str, bytes: num, turns: num, longOutputs: num }), JSON.parse(stdout));
}
