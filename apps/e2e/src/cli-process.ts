import type { ChildProcess } from "node:child_process";
import type { Server as NetServer } from "node:net";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { delimiter, dirname, join } from "node:path";
import process from "node:process";
import { normalizeSpawnCommand } from "tinyexec";
import * as z from "zod/mini";

export type CliHome = { home: string; cache: string; fakeBin: string; node: string };
export type Server = {
  output: () => { stdout: string; stderr: string };
  send: (text: string) => void;
  stop: () => Promise<void>;
};

const SCRUBBED =
  "NO_COLOR FORCE_COLOR ESTELA_PATH ESTELA_REDACT ESTELA_MCP_TOKEN CLAUDE_CONFIG_DIR CODEX_HOME DSH_HOME GROK_HOME GEMINI_CLI_HOME PI_CODING_AGENT_DIR XDG_DATA_HOME";
const NPM_QUIET = { npm_config_update_notifier: "false", npm_config_fund: "false", npm_config_audit: "false" };

export function smokeEnv(where: CliHome, openLog: string, extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  for (const name of SCRUBBED.split(" ")) {
    delete env[name];
  }
  const path = [where.fakeBin, dirname(where.node), env[pathKey] ?? ""].join(delimiter);
  const base = { HOME: where.home, USERPROFILE: where.home, XDG_CACHE_HOME: where.cache, [pathKey]: path };
  return { ...env, ...base, ESTELA_SMOKE_OPEN_LOG: openLog, ...NPM_QUIET, ...extra };
}

export const fakeOpener = process.platform !== "win32";
export const openArgs: readonly string[] = fakeOpener ? [] : ["--no-open"];
export const openedUrls = (log: string): string[] =>
  existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
export const openSeen = (log: string): boolean => !fakeOpener || openedUrls(log).length > 0;

function collect(child: ChildProcess) {
  let [stdout, stderr] = ["", ""];
  child.stdout?.setEncoding("utf8").on("data", (c: string) => (stdout += c));
  child.stderr?.setEncoding("utf8").on("data", (c: string) => (stderr += c));
  return () => ({ stdout, stderr });
}

export function run(cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const s = normalizeSpawnCommand(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    const child = spawn(s.command, s.args, s.options);
    const out = collect(child);
    child.on("error", reject).on("close", (code) => resolve({ code: code ?? 1, ...out() }));
  });
}

export function start(
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; input?: boolean }
): Server {
  const stdio: ["pipe" | "ignore", "pipe", "pipe"] = [opts.input ? "pipe" : "ignore", "pipe", "pipe"];
  const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio });
  const output = collect(child);
  const closed = new Promise<void>((r) => child.once("close", () => r()));
  return {
    output,
    send: (text) => void child.stdin!.write(text),
    async stop() {
      child.stdin?.end();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      await closed;
    }
  };
}

export async function waitFor(what: string, check: () => boolean, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

export const readyUrl = (text: string) => {
  const m = /(http:\/\/localhost:\d+\/__estela\/)#\/s\/([0-9a-f]+)/.exec(text);
  return m ? { base: m[1]!, traceId: m[2]! } : undefined;
};

const portSchema = z.object({ port: z.number() });

export const smokeOpenLog = (root: string, name: string): string => join(root, `opened-${name}.log`);

export async function listenLoopback(server: NetServer): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const parsed = portSchema.safeParse(server.address());
  if (!parsed.success) {
    server.close();
    throw new Error("failed to bind loopback port");
  }
  return parsed.data.port;
}

export const lanAddress = () =>
  Object.values(networkInterfaces())
    .flat()
    .find((e) => e?.family === "IPv4" && !e.internal)?.address;
