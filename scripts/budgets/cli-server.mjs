import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const SCRUBBED =
  "NO_COLOR FORCE_COLOR ESTELA_PATH ESTELA_REDACT CLAUDE_CONFIG_DIR CODEX_HOME DSH_HOME GROK_HOME GEMINI_CLI_HOME PI_CODING_AGENT_DIR XDG_DATA_HOME";
const RSS_PRELOAD = `data:text/javascript,${encodeURIComponent(
  "import { writeSync } from 'node:fs'; process.once('SIGTERM', () => { writeSync(2, '\\nestela-max-rss-kb ' + process.resourceUsage().maxRSS + '\\n'); process.exit(0) })"
)}`;
const DF_GLOBALS = ["__DEVFRAME_CONNECTION__", "__DEVFRAME_CONNECTION_META__", "__DEVFRAME_CONNECTION_AUTH_TOKEN__"];

let clientModule;
async function devframeClient(root) {
  if (!clientModule) {
    Object.defineProperty(globalThis, "localStorage", { value: undefined, configurable: true });
    const entry = createRequire(join(root, "apps/cli/package.json")).resolve("devframe/client");
    clientModule = await import(pathToFileURL(entry).href);
  }
  return clientModule;
}

export async function startServer(root, args, env, timeoutMs) {
  const { getDevframeRpcClient } = await devframeClient(root);
  const childEnv = { ...process.env };
  SCRUBBED.split(" ").forEach((k) => delete childEnv[k]);
  const startedAt = performance.now();
  const argv = [
    "--import",
    RSS_PRELOAD,
    join(root, "apps/cli/dist/bin.mjs"),
    ...args,
    "--no-auth",
    "--no-open",
    "--port",
    "0"
  ];
  const child = spawn(process.execPath, argv, {
    cwd: root,
    env: { ...childEnv, NO_COLOR: "1", ...env },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let [stdout, stderr] = ["", ""];
  child.stdout.setEncoding("utf8").on("data", (c) => (stdout += c));
  child.stderr.setEncoding("utf8").on("data", (c) => (stderr += c));
  const closed = new Promise((r) => child.once("close", r));

  const url = await new Promise((resolve, reject) => {
    let cleanup = () => {};
    const fail = (msg) => (
      cleanup(),
      child.kill("SIGKILL"),
      reject(new Error(`${msg}\n--- stdout\n${stdout}\n--- stderr\n${stderr}`))
    );
    const onData = () => {
      const m = /Ready: (\S+)/.exec(stdout);
      if (m) {
        cleanup();
        resolve(m[1]);
      }
    };
    const onExit = (code) => fail(`the CLI exited with ${code} before Ready`);
    const timer = setTimeout(() => fail(`no Ready line within ${timeoutMs} ms`), timeoutMs);
    cleanup = () => (clearTimeout(timer), child.stdout.off("data", onData), child.off("exit", onExit));
    child.stdout.on("data", onData);
    child.once("exit", onExit);
  });

  const [readyMs, base] = [performance.now() - startedAt, url.replace(/#.*$/, "")];
  let client;
  try {
    globalThis.location = new URL(base);
    DF_GLOBALS.forEach((k) => delete globalThis[k]);
    client = await getDevframeRpcClient({ baseURL: base, webmcp: false, callTimeout: 120_000 });
  } catch (error) {
    child.kill("SIGKILL");
    await closed;
    throw error;
  }
  return {
    startedAt,
    readyMs,
    traceId: /#\/s\/(.+)$/.exec(url)?.[1],
    call: (name, input) => client.call(`estela:${name}`, input),
    output: () => ({ stdout, stderr }),
    async stop() {
      await new Promise((r) => setTimeout(r, 300));
      client.close();
      child.kill("SIGTERM");
      const state = { killed: false };
      const timer = setTimeout(() => ((state.killed = true), child.kill("SIGKILL")), 30_000);
      await closed;
      clearTimeout(timer);
      if (state.killed) {
        throw new Error("the CLI did not exit within 30000 ms of SIGTERM and was killed");
      }
      const kib = /^estela-max-rss-kb (\d+)$/m.exec(stderr)?.[1];
      if (!kib) {
        throw new Error(`the CLI did not report its peak RSS\n--- stderr\n${stderr}`);
      }
      return Number(kib) * 1024;
    }
  };
}
