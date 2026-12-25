import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import pkg from "../../package.json" with { type: "json" };
import { runCli } from "./app.ts";

const stdinTTY = process.stdin.isTTY;
const FIX = "Run estela --help for usage.\n";
const missing = (name: string): string => resolve("/nonexistent", name);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.stdin.isTTY = stdinTTY;
});

function capture(): { stdout: () => string; stderr: () => string } {
  const [out, err]: [string[], string[]] = [[], []];
  vi.spyOn(process.stdout, "write").mockImplementation((c) => (out.push(String(c)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((c) => (err.push(String(c)), true));
  return { stdout: () => out.join(""), stderr: () => err.join("") };
}

const expectUsage = async (args: string[], msg: string) => {
  const c = capture();
  expect([await runCli(args), c.stdout(), c.stderr()]).toEqual([1, "", `${msg}\n${FIX}`]);
};

describe("runCli", () => {
  it("prints version and rejects invalid options, pre-command args, --pick misuse, non-loopback auth/mcp, and bad tokens", async () => {
    const io = capture();
    expect([await runCli(["--version"]), io.stdout()]).toEqual([0, `estela ${pkg.version}\n`]);
    await expectUsage(["--bogus", "/nonexistent/s.jsonl"], "unexpected: `--bogus`");
    for (const [cmd, ...args] of [
      ["build", "--port", "1", "build", "/nonexistent/s.jsonl"],
      ["mcp", "--no-open", "mcp"],
      ["export-atif", "/nonexistent/s.jsonl", "export-atif"],
      ["mcp", "--no-pick", "mcp", "/nonexistent/s.jsonl"],
      ["mcp", "--no-index", "mcp"]
    ] as [string, ...string[]][]) {
      await expectUsage(args, `put the session and options after \`${cmd}\``);
    }
    await expectUsage(["--pick", "/nonexistent/s.jsonl"], "--pick cannot be used with a session path");
    process.stdin.isTTY = false;
    await expectUsage(["--pick"], "--pick needs an interactive terminal");

    const dash = capture();
    expect(await runCli(["export-atif", "--", missing("-weird.jsonl")])).toBe(1);
    expect(dash.stderr()).toContain(`Could not export ${missing("-weird.jsonl")}: `);
    expect(await runCli([missing("a.jsonl"), "--", missing("b.jsonl")])).toBe(1);
    expect(dash.stderr()).toContain(`unexpected: \`${missing("b.jsonl")}\`\n${FIX}`);

    for (const flag of ["--no-auth", "--mcp"] as const) {
      for (const host of ["0.0.0.0", "::", "192.168.1.50"]) {
        await expectUsage([flag, "--host", host], `${flag} cannot be used with a non-loopback --host`);
      }
    }
    for (const token of ["two words", " padded", "tökén"]) {
      vi.stubEnv("ESTELA_MCP_TOKEN", token);
      await expectUsage(["--mcp"], "ESTELA_MCP_TOKEN must be visible ASCII characters without spaces");
    }
  });

  it("keeps stdout free on mcp failure and honors ESTELA_PATH precedence and empty fallback", async () => {
    const mcpIo = capture();
    expect([await runCli(["mcp", missing("session.jsonl")]), mcpIo.stdout()]).toEqual([1, ""]);
    expect(mcpIo.stderr()).toMatch(/^Could not load .*session\.jsonl: .+\nPass a canonical Estela JSON file/);

    const fromEnv = missing("from-env.jsonl");
    vi.stubEnv("ESTELA_PATH", fromEnv);
    const out = await mkdtemp(join(tmpdir(), "estela-path-"));
    try {
      const io = capture();
      for (const [action, ...args] of [
        ["load", "--no-open", "--no-index"],
        ["load", "mcp"],
        ["build", "build", "--out-dir", join(out, "report")],
        ["export", "export-atif", "--out", join(out, "a.json")],
        ["export", "export-otlp", "--out", join(out, "o.json")]
      ] as [string, ...string[]][]) {
        expect(await runCli(args)).toBe(1);
        expect(io.stderr()).toContain(`Could not ${action} ${fromEnv}: `);
      }
      expect(io.stderr().split(`${fromEnv}: `)).toHaveLength(6);
      expect(await runCli(["export-atif", missing("given.jsonl"), "--out", join(out, "g.json")])).toBe(1);
      expect(io.stderr()).toContain(`Could not export ${missing("given.jsonl")}: `);
      expect(io.stderr().split(`${fromEnv}: `)).toHaveLength(6);

      vi.stubEnv("ESTELA_PATH", "");
      expect(await runCli(["export-atif", "--out", join(out, "demo.json")])).toBe(0);
      expect(JSON.parse(await readFile(join(out, "demo.json"), "utf8"))).toHaveProperty("schema_version", "ATIF-v1.8");
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });
});
