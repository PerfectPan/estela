import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import http from "node:http";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import * as z from "zod/mini";

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type Env = Record<string, string>;
export type RunningDsh = Awaited<ReturnType<typeof startDshWeb>>;
export type HttpResponse = Awaited<ReturnType<typeof rpcPost>>;
export type MockAnthropicServer = Awaited<ReturnType<typeof startMockAnthropicServer>>;

const unwrap = <T>(r: PromiseSettledResult<T>): T => {
  if (r.status === "rejected") {
    throw r.reason;
  }
  return r.value;
};

function buildEnv(home: string, extra?: Env): Env {
  const drop = (k: string) =>
    /_API_KEY$/i.test(k) || k === "ESTELA_REDACT" || k.startsWith("DSH_") || k.toLowerCase().startsWith("npm_config_");
  const entries = Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !drop(e[0]));
  const xdg = { XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache") };
  const npm = { npm_config_cache: join(home, ".npm-cache"), npm_config_userconfig: join(home, ".npmrc") };
  return {
    ...Object.fromEntries(entries),
    HOME: home,
    USERPROFILE: home,
    ...xdg,
    ...npm,
    npm_config_audit: "false",
    npm_config_fund: "false",
    ...extra
  };
}

export const createDshEnv = (dshHome: string, fakeHome: string, extra?: Env) =>
  buildEnv(fakeHome, { DSH_HOME: dshHome, ...extra });

async function waitForPidExit(pid: number, timeoutMs = 10_000): Promise<void> {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await sleep(50);
  }
  throw new Error(`process ${pid} did not exit within ${timeoutMs}ms`);
}

async function terminateChild(child: ChildProcess): Promise<void> {
  if (child.exitCode === null && child.signalCode === null) {
    await new Promise<void>((resolve) => {
      const alive = () => child.exitCode === null && child.signalCode === null;
      const killT = setTimeout(() => {
        if (alive()) {
          child.kill("SIGKILL");
        }
      }, 5_000);
      let hardT: ReturnType<typeof setTimeout> | undefined;
      const done = () => (clearTimeout(killT), clearTimeout(hardT), resolve());
      hardT = setTimeout(() => (child.off("exit", done), done()), 12_000);
      child.once("exit", done);
      child.kill("SIGTERM");
    });
  }
  if (child.pid !== undefined) {
    await waitForPidExit(child.pid);
  }
}

async function execCmd(
  cmd: string,
  args: readonly string[],
  env: Env,
  timeout: number,
  tracker?: ProcessTracker,
  mustOk?: string,
  cwd?: string
) {
  const child = spawn(cmd, [...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  if (tracker) {
    tracker.activeChildren.add(child);
    if (child.pid !== undefined) {
      tracker.trackedPids.add(child.pid);
    }
  }
  const [outChunks, errChunks]: [string[], string[]] = [[], []];
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => outChunks.push(chunk));
  child.stderr.on("data", (chunk: string) => errChunks.push(chunk));
  const state = { timedOut: false };
  const isTimedOut = (): boolean => state.timedOut;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const timer = setTimeout(() => {
    state.timedOut = true;
    child.kill("SIGTERM");
    killTimer = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
    }, 5_000);
  }, timeout);
  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code ?? 1));
    });
    const [stdout, stderr] = [outChunks.join(""), errChunks.join("")];
    if (isTimedOut()) {
      throw new Error(`${mustOk ?? cmd} timed out after ${timeout}ms:\n${stdout.slice(-4000)}${stderr.slice(-4000)}`);
    }
    if (mustOk && exitCode !== 0) {
      throw new Error(`${mustOk} (${exitCode}):\n${stdout.slice(-4000)}${stderr.slice(-4000)}`);
    }
    return { exitCode, stdout, stderr };
  } finally {
    clearTimeout(timer);
    clearTimeout(killTimer);
    tracker?.activeChildren.delete(child);
  }
}

export async function listListeningPorts(pid: number): Promise<string[]> {
  const run = (c: string, a: string[]) => execCmd(c, a, buildEnv(dirname(pluginDir)), 10_000).catch(() => undefined);
  const lsof = await run("lsof", ["-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN", "-nP"]);
  if (lsof?.exitCode === 0) {
    return lsof.stdout
      .split("\n")
      .slice(1)
      .filter((l) => l.trim())
      .map((l) => /TCP\s+(\S+)\s+\(LISTEN\)/.exec(l)?.[1] ?? l.trim())
      .toSorted();
  }
  const ss = await run("ss", ["-ltnp"]);
  const rows = ss?.exitCode === 0 ? ss.stdout.split("\n").filter((l) => l.includes(`pid=${pid},`)) : [];
  return rows.map((l) => l.trim().split(/\s+/)[3] ?? l).toSorted();
}

export class ProcessTracker {
  readonly activeDsh = new Set<RunningDsh>();
  readonly activeChildren = new Set<ChildProcess>();
  readonly trackedPids = new Set<number>();
  async cleanupAll(): Promise<void> {
    await Promise.allSettled([...this.activeDsh].map((i) => i.stop()));
    this.activeDsh.clear();
    await Promise.allSettled([...this.activeChildren].map(terminateChild));
    this.activeChildren.clear();
    const open: string[] = [];
    for (const pid of this.trackedPids) {
      await waitForPidExit(pid);
      const ports = await listListeningPorts(pid);
      if (ports.length > 0) {
        open.push(`pid ${pid}: ${ports.join(", ")}`);
      }
    }
    if (open.length > 0) {
      throw new Error(`dsh processes left listening sockets open: ${open.join("; ")}`);
    }
  }
}

async function launchChromium(): Promise<Browser> {
  if (process.env.ESTELA_E2E_CHANNEL) {
    return chromium.launch({ channel: process.env.ESTELA_E2E_CHANNEL, headless: true });
  }
  return chromium.launch({ headless: true }).catch((e) => {
    if (process.env.CI) {
      throw e;
    }
    return chromium.launch({ channel: "chrome", headless: true });
  });
}

export async function prepareDshSession(o: {
  rootTmp: string;
  version: string;
  env: Env;
  tracker: ProcessTracker;
  dshBin?: string;
  onBrowser: (b: Browser) => void;
}) {
  const dir = (s: string) => join(o.rootTmp, s);
  const [npmHome, prefix, outDir] = [dir("npm-home"), dir("dsh-prefix"), dir("pack")];
  await Promise.all([npmHome, prefix, outDir].map((d) => fs.mkdir(d, { recursive: true })));
  const npmEnv = buildEnv(npmHome);
  const install = async () => {
    const args = [
      "i",
      "--prefix",
      prefix,
      `@deepseek-ai/dsh@${o.version}`,
      "--registry",
      "https://registry.npmjs.org/"
    ];
    await execCmd("npm", args, npmEnv, 180_000, o.tracker, `npm install @deepseek-ai/dsh@${o.version} failed`);
    return join(prefix, "node_modules/@deepseek-ai/dsh/lib/bin.js");
  };
  const pack = async () => {
    const args = ["pack", "--json", "--pack-destination", outDir];
    const p = await execCmd("pnpm", args, npmEnv, 60_000, o.tracker, "pnpm pack failed", pluginDir);
    return z.parse(z.object({ filename: z.string() }), JSON.parse(p.stdout)).filename;
  };
  const [dshRes, packRes, bRes] = await Promise.allSettled([
    o.dshBin ? Promise.resolve(o.dshBin) : install(),
    pack(),
    launchChromium().then((b) => (o.onBrowser(b), b))
  ]);
  const [dshBin, tarball, browser] = [unwrap(dshRes), unwrap(packRes), unwrap(bRes)];
  const addArgs = [dshBin, "plugin", "--profile", "web", "add", tarball];
  await execCmd(process.execPath, addArgs, o.env, 60_000, o.tracker, "dsh plugin add failed");
  return { dshBin, tarball, browser };
}

export async function setEnginesDsh(pkgPath: string, range: string) {
  const s = z.looseObject({ engines: z.looseObject({ dsh: z.string() }) });
  const pkg = z.parse(s, JSON.parse(await fs.readFile(pkgPath, "utf8")));
  pkg.engines.dsh = range;
  await fs.writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
}

export async function repackWithEnginesDsh(tgz: string, range: string, outDir: string, tracker: ProcessTracker) {
  const work = await fs.mkdtemp(join(outDir, "repack-"));
  const env = buildEnv(work);
  await execCmd("tar", ["-xzf", tgz, "-C", work], env, 30_000, tracker, "tar extract failed");
  await setEnginesDsh(join(work, "package/package.json"), range);
  const dest = join(outDir, "incompatible-dsh-estela.tgz");
  await execCmd("tar", ["-czf", dest, "-C", work, "package"], env, 30_000, tracker, "tar repack failed");
  await fs.rm(work, { recursive: true, force: true });
  return dest;
}

export const runDshCli = (bin: string, args: readonly string[], env: Env, tracker: ProcessTracker) =>
  execCmd(process.execPath, [bin, ...args], env, 60_000, tracker);

export async function startDshWeb(dshBin: string, env: Env, tracker: ProcessTracker) {
  const args = [dshBin, "--profile", "web", "--no-open", "--host", "127.0.0.1", "--port", "0"];
  const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  if (child.pid === undefined) {
    throw new Error("failed to spawn dsh web process");
  }
  const pid = child.pid;
  tracker.trackedPids.add(pid);
  tracker.activeChildren.add(child);
  let out = "";
  const append = (c: Buffer) => void (out += c.toString("utf8"));
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  child.once("exit", () => tracker.activeChildren.delete(child));
  let url = "";
  for (const end = Date.now() + 30_000; Date.now() < end && !url;) {
    url = /http:\/\/127\.0\.0\.1:\d+[^\s]*/.exec(out)?.[0] ?? "";
    if (!url) {
      if (child.exitCode !== null) {
        throw new Error(`dsh web exited early (${child.exitCode}):\n${out}`);
      }
      await sleep(150);
    }
  }
  if (!url) {
    await terminateChild(child);
    throw new Error(`timed out waiting for dsh web loopback URL:\n${out}`);
  }
  const u = new URL(url);
  const inst = {
    pid,
    url,
    port: Number(u.port),
    token: u.searchParams.get("token") ?? "",
    output: () => out,
    stop: async () => {
      try {
        await terminateChild(child);
      } finally {
        tracker.activeChildren.delete(child);
        tracker.activeDsh.delete(inst);
      }
    }
  };
  tracker.activeDsh.add(inst);
  return inst;
}

export async function rpcPost(
  port: number,
  ch: string,
  method: string,
  payload: unknown,
  o: { cookie?: string; headers?: Env } = {}
) {
  const t0 = performance.now();
  const headers = { "content-type": "application/json", ...o.headers, ...(o.cookie ? { cookie: o.cookie } : {}) };
  const rpcId = `smoke-${Math.random().toString(36).slice(2)}`;
  const body = JSON.stringify({ type: "client-request", rpcId, method, payload });
  const res = await fetch(`http://127.0.0.1:${port}${ch}/${method}`, { method: "POST", headers, body });
  return { status: res.status, ms: performance.now() - t0, text: await res.text() };
}

export async function dismissNotices(page: Page): Promise<void> {
  const quiet = (l: ReturnType<Page["locator"]>) =>
    l
      .first()
      .click({ force: true, timeout: 4_000 })
      .catch(() => {});
  await quiet(page.getByRole("button", { name: /continue|继续/i }));
  await page.waitForTimeout(400);
  const signIn = page.locator("[role=presentation]").filter({ hasText: /get started|开始使用/i });
  if ((await signIn.count()) > 0) {
    await quiet(signIn.first().locator("button"));
    await page.waitForTimeout(400);
  }
}

type PageOpts = {
  locale?: string;
  colorScheme?: "light" | "dark";
  viewport?: { width: number; height: number };
  deviceScaleFactor?: number;
};

export async function withDshPage<T>(
  browser: Browser,
  url: string,
  fn: (page: Page, ctx: BrowserContext) => Promise<T>,
  o: PageOpts = {}
): Promise<T> {
  const base = {
    viewport: o.viewport ?? { width: 1400, height: 900 },
    locale: o.locale ?? "en-US",
    colorScheme: o.colorScheme ?? "light"
  };
  const ctx = await browser.newContext(
    o.deviceScaleFactor ? { ...base, deviceScaleFactor: o.deviceScaleFactor } : base
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  try {
    await page.goto(url, { waitUntil: "networkidle" });
    await dismissNotices(page);
    return await fn(page, ctx);
  } finally {
    await ctx.close();
  }
}

export async function openSidebarSession(
  page: Page,
  id: string,
  o: { selectEstela?: boolean } = {}
): Promise<string[]> {
  const row = page.locator(`[data-row-key="session:${id}"]`).first();
  await row.waitFor({ state: "visible" });
  await row.click();
  await page.locator("[role=tab]").first().waitFor({ state: "visible" });
  const tabs = await page.locator("[role=tab]").allTextContents();
  if (o.selectEstela) {
    await page.getByRole("tab", { name: "Estela" }).click();
    await page.getByTestId("ledger").waitFor({ state: "visible" });
  }
  return tabs;
}

export const writeDshPatch = (dshHome: string, pref: "light" | "dark", locale: string) =>
  fs.writeFile(
    join(dshHome, "profiles/web/cordis.patch.yml"),
    `- id: ui-settings-general\n  name: "@deepseek-ai/dsh-client-ui-settings-general"\n  config:\n    welcomeNoticeVersion: 2026-09-28.1\n- id: ui-theme\n  name: "@deepseek-ai/dsh-client-ui-theme"\n  config:\n    preference: ${pref}\n- id: locale\n  name: "@deepseek-ai/dsh-client-locale"\n  config:\n    preference: ${locale}\n`,
    "utf8"
  );

type MockTool = { name?: string; input_schema?: { properties?: Record<string, unknown> } };
type Blk = [Record<string, unknown>, Record<string, unknown>[], number?, Promise<void>?];

export async function startMockAnthropicServer(sampleFile: string) {
  const finalMarker = "DSH9_LIVE_STREAM_FINAL_ANSWER";
  let agentCall = 0;
  const [step2Started, step2Gate] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const server = http.createServer(async (req, res) => {
    const raw = Buffer.concat(await Array.fromAsync(req, (c) => Buffer.from(c as Buffer | string))).toString("utf8");
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(raw || "{}") as Record<string, unknown>;
    } catch {
      /* ignore */
    }
    if (req.method === "GET" && req.url?.includes("/models")) {
      const data = [{ id: "deepseek-flash", display_name: "DeepSeek-V4.1-Flash" }];
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data }));
      return;
    }
    const tools = (Array.isArray(body.tools) ? body.tools : []) as MockTool[];
    const model = typeof body.model === "string" ? body.model : "deepseek-flash";
    const sse = (ev: string, data: Record<string, unknown> = {}) =>
      void res.write(`event: ${ev}\ndata: ${JSON.stringify({ type: ev, ...data })}\n\n`);
    const stream = async (id: string, inTok: number, blocks: Blk[], stop: string, outTok: number) => {
      const hdrs = { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" };
      res.writeHead(200, hdrs);
      const usage = { input_tokens: inTok, output_tokens: 1 };
      sse("message_start", { message: { id, type: "message", role: "assistant", model, content: [], usage } });
      for (const [index, [content_block, deltas, delay = 0, gate]] of blocks.entries()) {
        sse("content_block_start", { index, content_block });
        await gate;
        for (const delta of deltas) {
          if (delay > 0) {
            await sleep(delay);
          }
          sse("content_block_delta", { index, delta });
        }
        sse("content_block_stop", { index });
      }
      sse("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: outTok } });
      sse("message_stop");
      res.end();
    };
    const txtBlk = (parts: string[], delay?: number, gate?: Promise<void>): Blk => [
      { type: "text", text: "" },
      parts.map((text) => ({ type: "text_delta", text })),
      delay,
      gate
    ];
    if (tools.length === 0) {
      await stream("msg-aux", 16, [txtBlk(["Live stream smoke"])], "end_turn", 4);
      return;
    }
    if (++agentCall === 1) {
      const byName = (t: MockTool) => t.name === "read_file" || t.name === "fs_read" || t.name === "read";
      const byRe = (t: MockTool) => /read/i.test(t.name ?? "") && !/edit|write/i.test(t.name ?? "");
      const readTool = tools.find(byName) ?? tools.find(byRe);
      const pathKey = Object.keys(readTool?.input_schema?.properties ?? {}).find((k) => /path|file/i.test(k)) ?? "path";
      const think = "Inspecting |workspace |file |for |live |stream |check.".split("|");
      const b0: Blk = [
        { type: "thinking", thinking: "" },
        think.map((t) => ({ type: "thinking_delta", thinking: t })),
        80
      ];
      if (readTool?.name) {
        const arg = [{ type: "input_json_delta", partial_json: JSON.stringify({ [pathKey]: sampleFile }) }];
        const b1: Blk = [{ type: "tool_use", id: "toolu_dsh9_1", name: readTool.name, input: {} }, arg, 60];
        await stream("msg-step-1", 320, [b0, b1], "tool_use", 45);
      } else {
        await stream("msg-step-1", 320, [b0, txtBlk(["Step 1 complete."])], "end_turn", 18);
      }
      return;
    }
    step2Started.resolve();
    const parts = [`${finalMarker}: `, "real ", "dsh ", "streaming ", "verified!"];
    await stream("msg-step-2", 480, [txtBlk(parts, 80, step2Gate.promise)], "end_turn", 68);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("failed to bind mock Anthropic server");
  }
  return {
    port: addr.port,
    finalMarker,
    waitForStep2Start: () => step2Started.promise,
    releaseStep2: () => step2Gate.resolve(),
    close: () => new Promise<void>((r) => server.close(() => r()))
  };
}
