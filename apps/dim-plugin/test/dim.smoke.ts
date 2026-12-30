import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import http from "node:http";
import { delimiter, dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { x } from "tinyexec";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import * as z from "zod/mini";

const DIM_SMOKE_VERSION = "0.1.0-alpha.41";
const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
const TARGET_DIM = process.env.ESTELA_DIM_VERSION || DIM_SMOKE_VERSION;
const SMOKE_SECRET = "sk-ant-api03-dimsmokesecret1234567890abcdef";
const KEEP_TMP = process.env.ESTELA_SMOKE_KEEP === "1";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
// eslint-disable-next-line no-control-regex
const webUrlPattern = /https?:\/\/127\.0\.0\.1:\d+\S*#[^\s\x1b]+/;
const packJsonSchema = z.object({ filename: z.string() });
const chatReqSchema = z.object({
  tools: z.optional(
    z.array(
      z.looseObject({
        name: z.optional(z.string()),
        function: z.optional(z.looseObject({ name: z.optional(z.string()) }))
      })
    )
  ),
  messages: z.optional(z.array(z.looseObject({ role: z.optional(z.string()) })))
});

interface MockServerHandle {
  readonly port: number;
  close(): Promise<void>;
}

async function startMockOpenAiServer(): Promise<MockServerHandle> {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
    if (req.method === "GET" && req.url?.includes("/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "dim-smoke-model", object: "model" }] }));
      return;
    }
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const parsed = z.safeParse(chatReqSchema, bodyText ? JSON.parse(bodyText) : {});
    const hasReadTool = Boolean(
      parsed.success && parsed.data.tools?.some((t) => t.function?.name === "read" || t.name === "read")
    );
    const sawToolResult = Boolean(parsed.success && parsed.data.messages?.some((m) => m.role === "tool"));

    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const emit = (payload: Record<string, unknown>) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    const base = { id: "chatcmpl-dim-smoke", object: "chat.completion.chunk", model: "dim-smoke-model" };
    if (hasReadTool && !sawToolResult) {
      emit({
        ...base,
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [{ index: 0, id: "call_read_1", type: "function", function: { name: "read", arguments: "" } }]
            }
          }
        ]
      });
      emit({
        ...base,
        choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"path":"note.txt"}' } }] } }]
      });
      emit({
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 40, completion_tokens: 5, total_tokens: 45 }
      });
    } else {
      emit({ ...base, choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "Thinking briefly." } }] });
      emit({ ...base, choices: [{ index: 0, delta: { content: "Dim smoke reply complete." } }] });
      emit({
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 15,
          total_tokens: 135,
          prompt_tokens_details: { cached_tokens: 40 }
        }
      });
    }
    res.write("data: [DONE]\n\n");
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("failed to bind mock OpenAI server");
  }
  return { port: addr.port, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

function buildSmokeEnv(fakeHome: string, extra: Record<string, string> = {}): Record<string, string> {
  const drop = (k: string) =>
    /_API_KEY$/i.test(k) || k === "ESTELA_REDACT" || k.startsWith("DIM_") || k.toLowerCase().startsWith("npm_config_");
  const base = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && !drop(entry[0]))
  );
  return {
    ...base,
    PATH: [dirname(process.execPath), base.PATH].filter(Boolean).join(delimiter),
    HOME: fakeHome,
    USERPROFILE: fakeHome,
    XDG_CONFIG_HOME: join(fakeHome, ".config"),
    XDG_CACHE_HOME: join(fakeHome, ".cache"),
    npm_config_cache: join(fakeHome, ".npm-cache"),
    npm_config_userconfig: join(fakeHome, ".npmrc"),
    npm_config_audit: "false",
    npm_config_fund: "false",
    ...extra
  };
}

async function runCli(
  bin: string,
  args: readonly string[],
  env: Record<string, string>,
  cwd: string,
  label: string
): Promise<string> {
  const proc = await x(process.execPath, [bin, ...args], {
    nodeOptions: { cwd, env },
    nodePath: false,
    throwOnError: false
  });
  if (proc.exitCode !== 0) {
    throw new Error(`${label} failed (${proc.exitCode}):\n${proc.stdout.slice(-4000)}${proc.stderr.slice(-4000)}`);
  }
  return `${proc.stdout}\n${proc.stderr}`;
}

async function waitForWebUrl(child: ChildProcess, getOutput: () => string): Promise<string> {
  for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
    const match = webUrlPattern.exec(getOutput());
    if (match?.[0]) {
      return match[0];
    }
    if (child.exitCode !== null) {
      throw new Error(`dima web exited early (${child.exitCode}):\n${getOutput()}`);
    }
    await sleep(150);
  }
  throw new Error(`timed out waiting for dima web URL:\n${getOutput()}`);
}

async function stopProcess(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  await new Promise<void>((resolve) => {
    const killTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    child.once("exit", () => {
      clearTimeout(killTimer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

async function openEstelaPanel(page: Page): Promise<void> {
  await page.locator(".rw-extension-trigger").first().click();
  await page.locator(".rw-extension-option", { hasText: "Estela" }).first().click();
  await page.locator(".rw-extension-root").first().waitFor({ state: "visible" });
}

describe("Dim plugin end-to-end smoke", () => {
  let [rootDir, dimHome, fakeHome, workDir, dimaBin, modelConfigPath, webUrl, sessionId] = [
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    ""
  ];
  let smokeEnv: Record<string, string> = {};
  let mockServer: MockServerHandle | undefined;
  let webProc: ChildProcess | undefined;
  let browser: Browser | undefined;

  beforeAll(async () => {
    // Use short /tmp prefix to stay under macOS AF_UNIX SUN_LEN socket path limits.
    rootDir = await fs.mkdtemp(join("/tmp", "dim-smoke-"));
    dimHome = join(rootDir, "h");
    fakeHome = join(rootDir, "u");
    workDir = join(rootDir, "w");
    const [prefixDir, packDir, pluginExtractDir] = [join(rootDir, "p"), join(rootDir, "k"), join(rootDir, "ext")];
    await Promise.all(
      [dimHome, fakeHome, workDir, prefixDir, packDir, pluginExtractDir].map((d) => fs.mkdir(d, { recursive: true }))
    );
    await fs.writeFile(join(workDir, "note.txt"), "hello from note\n");

    mockServer = await startMockOpenAiServer();
    modelConfigPath = join(rootDir, "model.json");
    await fs.writeFile(
      modelConfigPath,
      JSON.stringify(
        {
          defaultModel: { providerId: "mock", modelId: "dim-smoke-model" },
          providers: [
            {
              id: "mock",
              kind: "openai-chat",
              baseUrl: `http://127.0.0.1:${mockServer.port}/v1`,
              apiKeyEnv: "MOCK_DIM_KEY",
              models: [
                { id: "dim-smoke-model", contextWindow: 128000, maxOutputTokens: 4096, config: { maxTokens: 1024 } }
              ]
            }
          ]
        },
        null,
        2
      )
    );
    smokeEnv = buildSmokeEnv(fakeHome, { MOCK_DIM_KEY: "smoke-key", DIMCODE_UPDATE_CHECK: "0" });

    if (process.env.ESTELA_DIM_BIN) {
      dimaBin = process.env.ESTELA_DIM_BIN;
    } else {
      const installProc = await x(
        "npm",
        ["install", "--prefix", prefixDir, "--no-audit", "--no-fund", `dimcode-alpha@${TARGET_DIM}`],
        { nodeOptions: { env: smokeEnv }, nodePath: false, throwOnError: false }
      );
      if (installProc.exitCode !== 0) {
        throw new Error(
          `npm install dimcode-alpha@${TARGET_DIM} failed (${installProc.exitCode}):\n${installProc.stdout}${installProc.stderr}`
        );
      }
      dimaBin = join(prefixDir, "node_modules/.bin/dima");
    }

    const packProc = await x("pnpm", ["pack", "--json", "--pack-destination", packDir], {
      nodeOptions: { cwd: pluginDir, env: smokeEnv },
      nodePath: false,
      throwOnError: false
    });
    if (packProc.exitCode !== 0) {
      throw new Error(`pnpm pack failed (${packProc.exitCode}):\n${packProc.stdout}${packProc.stderr}`);
    }
    const tarball = z.parse(packJsonSchema, JSON.parse(packProc.stdout)).filename;
    const tarProc = await x("tar", ["-xzf", tarball, "-C", pluginExtractDir, "--strip-components=1"], {
      nodePath: false,
      throwOnError: false
    });
    if (tarProc.exitCode !== 0) {
      throw new Error(`tar extract failed (${tarProc.exitCode}):\n${tarProc.stderr}`);
    }

    const dimArgs = ["--home", dimHome, "--model-config", modelConfigPath];
    const execOut = await runCli(
      dimaBin,
      [...dimArgs, "exec", "--permission", "read-only", "-p", `Check ${fakeHome}/secret.txt with ${SMOKE_SECRET}`],
      smokeEnv,
      workDir,
      "dima exec"
    );
    sessionId = /(?:session|session[_\s-]*id)["']?\s*[:=]\s*["']?([0-9a-f-]{8,})/i.exec(execOut)?.[1] ?? "";
    if (!sessionId) {
      throw new Error(`could not parse session id from dima exec output:\n${execOut}`);
    }

    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    const nodeSource = existsSync(join(dirname(process.execPath), npmBin)) ? "system" : "download";
    await runCli(
      dimaBin,
      [...dimArgs, "runtime", "config", "node", "--source", nodeSource],
      smokeEnv,
      workDir,
      "dima runtime config node"
    );
    await runCli(dimaBin, [...dimArgs, "runtime", "install", "node"], smokeEnv, workDir, "dima runtime install node");
    let nodeReady = false;
    let lastRuntimeList = "";
    for (const deadline = Date.now() + 180_000; Date.now() < deadline;) {
      lastRuntimeList = await runCli(dimaBin, [...dimArgs, "runtime", "list"], smokeEnv, workDir, "dima runtime list");
      if (
        /node[\s\S]*ready/i.test(lastRuntimeList) &&
        !/installing|downloading|acquiring|pending/i.test(lastRuntimeList)
      ) {
        nodeReady = true;
        break;
      }
      if (/node[\s\S]*(?:failed|error)/i.test(lastRuntimeList)) {
        break;
      }
      await sleep(500);
    }
    if (!nodeReady) {
      const daemonTail = (await fs.readFile(join(dimHome, "rust/daemon.log"), "utf8").catch(() => "")).slice(-2000);
      throw new Error(
        `Dim node runtime did not become ready (source=${nodeSource}):\n${lastRuntimeList}\n${daemonTail}`
      );
    }

    const pluginInstallOut = await runCli(
      dimaBin,
      [...dimArgs, "plugin", "install", pluginExtractDir],
      smokeEnv,
      workDir,
      "dima plugin install"
    );
    if (!/status=running/i.test(pluginInstallOut)) {
      throw new Error(`expected plugin install status=running:\n${pluginInstallOut}`);
    }
    const pluginListOut = await runCli(dimaBin, [...dimArgs, "plugin", "list"], smokeEnv, workDir, "dima plugin list");
    if (!/estela[\s\S]*running/i.test(pluginListOut)) {
      throw new Error(`expected estela running in plugin list:\n${pluginListOut}`);
    }

    webProc = spawn(process.execPath, [dimaBin, ...dimArgs, "web", "--no-open"], {
      cwd: workDir,
      env: smokeEnv,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let webOutput = "";
    webProc.stdout?.on("data", (c: Buffer) => {
      webOutput += c.toString("utf8");
    });
    webProc.stderr?.on("data", (c: Buffer) => {
      webOutput += c.toString("utf8");
    });
    webUrl = await waitForWebUrl(webProc, () => webOutput);
    browser = process.env.ESTELA_E2E_CHANNEL
      ? await chromium.launch({ channel: process.env.ESTELA_E2E_CHANNEL, headless: true })
      : await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await stopProcess(webProc);
    if (dimaBin && dimHome) {
      await runCli(dimaBin, ["--home", dimHome, "daemon", "stop"], smokeEnv, workDir, "dima daemon stop").catch(
        () => {}
      );
    }
    await browser?.close();
    await mockServer?.close();
    if (!KEEP_TMP && rootDir) {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });

  it("verifies DIM-1 through DIM-6 in Dim web with zero console or page errors", async () => {
    const context = await browser!.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => errors.push(err.message));

    try {
      await page.goto(webUrl, { waitUntil: "networkidle" });
      await page.goto(`${new URL(webUrl).origin}/chat/${sessionId}`, { waitUntil: "networkidle" });
      const htmlBefore = await page.evaluate(() => [
        document.documentElement.getAttribute("data-theme"),
        document.documentElement.getAttribute("lang")
      ]);

      // DIM-1: enable Estela extension and mount <estela-workspace> in shadow root.
      await openEstelaPanel(page);
      await page.locator("estela-workspace").waitFor({ state: "visible" });
      await page.locator('estela-workspace [data-testid="ledger"]').waitFor({ state: "visible" });

      // DIM-2: stacked narrow sidebar layout, metrics, tool round-trip, and inspector tabs.
      const layout = await page.evaluate(() => {
        const host = document.querySelector(".rw-extension-root")?.shadowRoot?.querySelector("estela-workspace");
        const sr = host?.shadowRoot;
        return {
          ledgerBox: sr?.querySelector('[data-testid="ledger"]')?.getBoundingClientRect().toJSON() as
            | DOMRect
            | undefined,
          inspectorBox: sr?.querySelector('[data-testid="inspector"]')?.getBoundingClientRect().toJSON() as
            | DOMRect
            | undefined,
          text: sr?.textContent ?? "",
          theme: host?.getAttribute("data-theme"),
          lang: host?.getAttribute("lang")
        };
      });
      expect(layout.ledgerBox && layout.inspectorBox).toBeTruthy();
      expect(layout.ledgerBox!.y + layout.ledgerBox!.height).toBeLessThanOrEqual(layout.inspectorBox!.y + 2);
      expect(layout.ledgerBox!.width).toBeGreaterThanOrEqual(380);
      expect(layout.text).toContain("120");
      expect(layout.text).toContain("15");

      // DIM-3: theme & locale follow Dim without mutating document.documentElement.
      expect(Boolean(layout.theme && layout.lang)).toBe(true);
      expect(
        await page.evaluate(() => [
          document.documentElement.getAttribute("data-theme"),
          document.documentElement.getAttribute("lang")
        ])
      ).toEqual(htmlBefore);

      // DIM-4: select request, inspect tabs, and verify redaction across view & Raw.
      await page
        .locator('estela-workspace [role="listitem"][data-row-type="event"]', { hasText: /请求|request/i })
        .first()
        .click();
      for (const tabLabel of [
        /^(Input|输入)$/i,
        /^(Output|输出)$/i,
        /^(Model saw|模型所见)$/i,
        /^(Compare|对比)$/i,
        /^(Raw|原始记录)$/i
      ]) {
        await page.locator("estela-workspace").getByRole("tab", { name: tabLabel }).waitFor({ state: "visible" });
      }
      const rawTab = page.locator("estela-workspace").getByRole("tab", { name: /^(Raw|原始记录)$/i });
      await rawTab.scrollIntoViewIfNeeded();
      await rawTab.click();
      await page.waitForTimeout(500);
      const fullText = await page.evaluate(
        () =>
          document.querySelector(".rw-extension-root")?.shadowRoot?.querySelector("estela-workspace")?.shadowRoot
            ?.textContent ?? ""
      );
      expect(fullText).not.toContain(SMOKE_SECRET);
      expect(fullText).not.toContain(fakeHome);

      // DIM-5: Export report downloads redacted HTML that opens cleanly from file://.
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.locator('estela-workspace [data-testid="export-report"]').click()
      ]);
      expect(download.suggestedFilename()).toMatch(/^estela-report-.*\.html$/);
      const reportPath = join(rootDir, download.suggestedFilename());
      await download.saveAs(reportPath);
      const reportHtml = await fs.readFile(reportPath, "utf8");
      expect(reportHtml).not.toContain(SMOKE_SECRET);
      expect(reportHtml).not.toContain(fakeHome);

      const reportPage = await context.newPage();
      await reportPage.goto(pathToFileURL(reportPath).href, { waitUntil: "load" });
      expect((await reportPage.evaluate(() => document.body.textContent)).length).toBeGreaterThan(0);
      await reportPage.close();

      // DIM-6: remove plugin cleanly; zero console/page errors.
      await runCli(
        dimaBin,
        ["--home", dimHome, "--model-config", modelConfigPath, "plugin", "remove", "estela"],
        smokeEnv,
        workDir,
        "dima plugin remove"
      );
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
