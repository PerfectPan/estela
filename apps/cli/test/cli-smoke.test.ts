import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertTrace } from "@rivus/estela-kernel";
import { describe, expect, it } from "vite-plus/test";

const cliDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(cliDir, "../..");
const demo = join(repoRoot, "fixtures/demo.trace.json");
const webDir = join(repoRoot, "apps/web");
const STRIP =
  "ESTELA_PATH ESTELA_REDACT ESTELA_MCP_TOKEN CLAUDE_CONFIG_DIR CODEX_HOME DSH_HOME GROK_HOME GEMINI_CLI_HOME PI_CODING_AGENT_DIR XDG_DATA_HOME";

function makeEnv(home?: string, cache?: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.NO_COLOR;
  if (!home || !cache) {
    return env;
  }
  for (const k of STRIP.split(" ")) {
    delete env[k];
  }
  return { ...env, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: cache };
}

function exec(
  cmd: string,
  args: string[],
  o: { cwd?: string; env?: NodeJS.ProcessEnv; stdin?: string; stopOn?: string } = {}
) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: o.cwd ?? cliDir, env: o.env ?? makeEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let [stdout, stderr, done] = ["", "", false];
    let timer: NodeJS.Timeout | undefined;
    const finish = (code = 0) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        child.once("close", (c) => resolve({ code: c ?? code, stdout, stderr }));
      } else {
        resolve({ code: child.exitCode ?? code, stdout, stderr });
      }
    };
    if (o.stopOn) {
      timer = setTimeout(() => finish(1), 20_000);
    }
    child.stdout.setEncoding("utf8").on("data", (c: string) => {
      stdout += c;
      if (o.stopOn && stdout.slice(0, stdout.lastIndexOf("\n")).includes(o.stopOn)) {
        finish(0);
      }
    });
    child.stderr.setEncoding("utf8").on("data", (c: string) => void (stderr += c));
    child.on("error", reject).once("close", (c) => finish(c ?? 1));
    child.stdin.end(o.stdin ?? "");
  });
}

const mcpCall = (args: string[], env: NodeJS.ProcessEnv, name: string, toolArgs: Record<string, unknown>) =>
  exec(process.execPath, ["bin.mjs", ...args], {
    env,
    stopOn: '"id":2',
    stdin:
      [
        `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"s","version":"0"}}}`,
        `{"jsonrpc":"2.0","method":"notifications/initialized"}`,
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: toolArgs } })
      ].join("\n") + "\n"
  });

async function treeContains(dir: string, needle: string): Promise<boolean> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() ? await treeContains(p, needle) : (await readFile(p)).includes(needle)) {
      return true;
    }
  }
  return false;
}

describe("cli smoke", () => {
  it("build reads the session once and writes portable output without escape sequences", async () => {
    if (!existsSync(join(webDir, "dist/index.html"))) {
      const r = await exec(join(webDir, "node_modules/.bin/vp"), ["build"], { cwd: webDir });
      if (r.code !== 0) {
        throw new Error(r.stderr);
      }
    }
    const outDir = await mkdtemp(join(tmpdir(), "at-m4a-build-"));
    const hook =
      `import fs from 'node:fs';import{syncBuiltinESMExports}from'node:module';let n=0;const o=fs.createReadStream;` +
      `fs.createReadStream=function(p,a){if(String(p).endsWith('demo.trace.json')&&!(a&&a.end!=null))n++;return o.call(this,p,a)};` +
      `syncBuiltinESMExports();process.on('exit',()=>process.stderr.write('full-reads='+n+'\\n'))`;
    try {
      const preload = `data:text/javascript,${encodeURIComponent(hook)}`;
      const res = await exec(process.execPath, ["--import", preload, "bin.mjs", "build", demo, "--out-dir", outDir]);
      expect([res.code, res.stderr.includes("full-reads=1\n"), res.stdout.includes("\u001b")]).toEqual([
        0,
        true,
        false
      ]);
      expect([res.stdout.includes("Load:"), res.stdout.includes("Write:")]).toEqual([true, true]);
      expect([await treeContains(outDir, homedir()), await treeContains(outDir, repoRoot)]).toEqual([false, false]);
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it("S10: mcp reconstruct returns completeness and keeps stdout pure JSON-RPC", async () => {
    const raw: unknown = JSON.parse(await readFile(demo, "utf8"));
    assertTrace(raw, demo);
    const at = raw.events.findIndex((e) => e.kind === "compaction");
    const req = raw.events.slice(at).find((e) => e.kind === "request" && !e.agentId)!;
    const { stdout } = await mcpCall(["mcp", demo], makeEnv(), "estela_reconstruct", { eventId: req.id });
    expect([stdout.includes('"id":2'), stdout.includes("completeness")]).toEqual([true, true]);
    for (const line of stdout.split("\n").filter((l) => l.trim())) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it("mcp --no-index serves catalog without creating, opening, or modifying index.sqlite", async () => {
    const root = await mkdtemp(join(tmpdir(), "estela-mcp-no-index-"));
    const p = (rel: string) => join(root, rel);
    try {
      const sFile = p("home/.claude/projects/app/session.jsonl");
      const sentinel = p("sentinel/rivus-estela/index.sqlite");
      await Promise.all([
        mkdir(join(sFile, ".."), { recursive: true }),
        mkdir(p("fresh")),
        mkdir(p("default")),
        mkdir(join(sentinel, ".."), { recursive: true })
      ]);
      const rec = {
        type: "user",
        uuid: "u-1",
        timestamp: "2026-02-01T00:00:00.000Z",
        sessionId: "s-no-index",
        version: "2.0.0",
        cwd: p("home/work/demo"),
        message: { role: "user", content: "Check no-index" }
      };
      await Promise.all([writeFile(sFile, `${JSON.stringify(rec)}\n`), writeFile(sentinel, "not-a-sqlite-database")]);
      const list = (args: string[], cache: string) =>
        mcpCall(args, makeEnv(p("home"), p(cache)), "estela_list_sessions", { agent: "claude-code" });
      const [r1, r2, r3] = await Promise.all([
        list(["mcp", "--no-index"], "fresh"),
        list(["mcp", "--no-index"], "sentinel"),
        list(["mcp"], "default")
      ]);
      for (const r of [r1, r2]) {
        expect(r.stdout).toContain("Check no-index");
        expect(r.stderr).not.toContain("session index unavailable");
      }
      expect(await readdir(p("fresh"))).toEqual([]);
      expect(await readFile(sentinel, "utf8")).toBe("not-a-sqlite-database");
      expect(r3.stdout).toContain("Check no-index");
      expect(existsSync(p("default/rivus-estela/index.sqlite"))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
