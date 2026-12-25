import type { CliHome, Server } from "./cli-process.ts";
import { chmod, cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server as NetServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { spawn as spawnPty } from "node-pty";
import { afterAll, describe, expect, inject, it } from "vite-plus/test";
import * as z from "zod/mini";
import cliPackage from "../../cli/package.json" with { type: "json" };
import { fakeOpener, openArgs, openedUrls, openSeen, readyUrl, run, smokeEnv, start, waitFor } from "./cli-process.ts";
import { claudeAssistant, claudeUser } from "./fixture-home.ts";
import { expectCleanOutput, mcpClient, sessions } from "./mcp-client.ts";
import { repo } from "./prepare-run.ts";

const ctx = inject("smoke");
const openLog = (name: string) => join(ctx.root, `opened-${name}.log`);
const runCli = (args: string[], name: string, extra?: Record<string, string>) =>
  run(ctx.node, [ctx.bin, ...args], { cwd: ctx.installDir, env: smokeEnv(ctx, openLog(name), extra) });
const portOf = (s: NetServer) => z.object({ port: z.number() }).parse(s.address()).port;
const cannotLock = process.platform === "win32" || process.getuid?.() === 0;
const REQ_FILES =
  "LICENSE README.md package.json dist/bin.mjs dist/cli.mjs dist/THIRD-PARTY-NOTICES.txt dist/web/index.html dist/fixtures/demo.trace.json skills/estela/SKILL.md";

describe("installed tarball", () => {
  it("ships dist, skill, README, license, notices; CLI flags, --help, --version, Node 22 check", async () => {
    expect(ctx.files).toEqual(expect.arrayContaining(REQ_FILES.split(" ")));
    const allowed = new Set(["LICENSE", "README.md", "package.json", "CHANGELOG.md", "skills/estela/SKILL.md"]);
    expect(ctx.files.filter((f) => !allowed.has(f) && !f.startsWith("dist/"))).toEqual([]);
    const shipped = await readFile(join(ctx.installDir, "node_modules/@rivus/estela/skills/estela/SKILL.md"), "utf8");
    expect(shipped).toBe(await readFile(join(repo, "skills/estela/SKILL.md"), "utf8"));

    const help = await run("npx", ["--no-install", "estela", "--help"], {
      cwd: ctx.installDir,
      env: smokeEnv(ctx, openLog("help"))
    });
    expect(help).toMatchObject({ code: 0, stderr: "" });
    expect(help.stdout.split("\n")[0]).toBe(`estela ${cliPackage.version}`);
    expect(help.stdout).toContain("--pick");
    expect(help.stdout).toContain("export-otlp");
    expect(await runCli(["--version"], "ver")).toMatchObject({ code: 0, stdout: `estela ${cliPackage.version}\n` });
    const bogus = { code: 1, stderr: "unexpected: `--bogus`\nRun estela --help for usage.\n" };
    expect(await runCli(["--bogus", ctx.claudePlain], "bogus")).toMatchObject(bogus);
    const noAuth = await runCli(["--no-auth", "--host", "0.0.0.0"], "no-auth");
    expect(noAuth.stderr).toContain("--no-auth cannot be used with a non-loopback --host");
  });

  it("S13: Node 22 gets one line naming Node.js 24", async () => {
    const n22Args = ["-y", "--registry", ctx.registry, "node@22", ctx.bin, "--help"];
    const node22 = await run("npx", n22Args, { cwd: ctx.installDir, env: smokeEnv(ctx, openLog("s13")) });
    expect([node22.code, `${node22.stdout}${node22.stderr}`]).toEqual([1, "estela requires Node.js 24 or later.\n"]);
  });

  it("S15: build static report + rebuild/non-empty guard; export-atif/otlp + redaction", async () => {
    const outDir = join(ctx.root, "s15-report");
    const built = await runCli(["build", ctx.claudePlain, "--out-dir", outDir], "s15");
    expect(built.code, built.stderr).toBe(0);
    expect(`${built.stdout}${built.stderr}`).not.toContain("\u001B");
    expect(built.stdout).toContain("Load: 9 events");
    expect(built.stdout).toContain("Redact: redacted 9 events");
    expect(await readdir(outDir)).toEqual(["index.html"]);
    const expectNoPath = (text: string, dir: string) => {
      const variants = new Set([
        dir,
        dir.replaceAll("\\", "/"),
        JSON.stringify(dir).slice(1, -1),
        JSON.stringify(JSON.stringify(dir)).slice(2, -2)
      ]);
      for (const needle of variants) {
        expect(text).not.toContain(needle);
      }
    };
    const html = await readFile(join(outDir, "index.html"), "utf8");
    expectNoPath(html, ctx.home);
    expectNoPath(html, homedir());
    expect((await runCli(["build", ctx.claudePlain, "--out-dir", outDir], "s15-re")).code).toBe(0);

    const nonEmpty = join(ctx.root, "build-non-empty");
    await mkdir(nonEmpty, { recursive: true });
    await writeFile(join(nonEmpty, "keep.txt"), "keep", "utf8");
    const ref = await runCli(["build", ctx.claudePlain, "--out-dir", nonEmpty], "ref");
    expect(ref.stderr).toContain("Could not write build output:");

    const session = join(ctx.root, "export-smoke.jsonl");
    const secret = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF";
    const fixtureFile = `${ctx.home}/secret-export/a.ts`;
    const expOpts = { timestamp: "2026-01-01T00:00:00.000Z", cwd: `${ctx.home}/secret-export` };
    const toolUse = {
      type: "tool_use",
      id: "tu-exp",
      name: "Read",
      input: { file_path: fixtureFile }
    };
    await writeFile(
      session,
      claudeUser("u-exp", `Read ${fixtureFile} ${secret}`, expOpts) +
        claudeAssistant("a-exp", [toolUse], { requestId: "req-exp", stop: "tool_use", extra: expOpts })
    );
    const [atifPath, otlpPath] = [join(ctx.root, "out.atif.json"), join(ctx.root, "out.otlp.json")];
    expect((await runCli(["export-atif", session, "--out", atifPath], "atif")).code).toBe(0);
    const atif = await readFile(atifPath, "utf8");
    expectNoPath(atif, ctx.home);
    expect(atif).not.toContain(secret);
    expect(atif).toContain("~/secret-export/a.ts");
    expect(JSON.parse(atif)).toMatchObject({ schema_version: "ATIF-v1.8" });
    expect((await runCli(["export-otlp", session, "--out", otlpPath], "otlp", { ESTELA_REDACT: "0" })).code).toBe(0);
    const otlpSchema = z.object({
      resourceSpans: z.array(
        z.object({
          scopeSpans: z.array(
            z.object({
              spans: z.array(
                z.object({
                  attributes: z.optional(
                    z.array(z.object({ key: z.string(), value: z.object({ stringValue: z.optional(z.string()) }) }))
                  )
                })
              )
            })
          )
        })
      )
    });
    const otlp = z.parse(otlpSchema, JSON.parse(await readFile(otlpPath, "utf8")));
    const toolArgsRaw = otlp.resourceSpans
      .flatMap((rs) => rs.scopeSpans)
      .flatMap((ss) => ss.spans)
      .flatMap((s) => s.attributes ?? [])
      .find((a) => a.key === "gen_ai.tool.call.arguments")?.value.stringValue;
    expect(z.parse(z.object({ file_path: z.string() }), JSON.parse(toolArgsRaw ?? "{}")).file_path).toBe(fixtureFile);
  });

  it("S2, port errors, and S16 --pick: dev server OTP launch, busy --port exit, and TTY picker", async () => {
    const log = openLog("s2");
    const s2 = start(ctx.node, [ctx.bin, ctx.claudePlain, "--port", "0", ...openArgs], {
      cwd: ctx.installDir,
      env: smokeEnv(ctx, log)
    });
    try {
      await waitFor("Ready line", () => readyUrl(s2.output().stdout) !== undefined && openSeen(log));
      const r = readyUrl(s2.output().stdout)!;
      expect(s2.output().stdout).toContain(`Ready: ${r.base}#/s/${r.traceId}`);
      if (fakeOpener) {
        expect(openedUrls(log)[0]).toMatch(
          new RegExp(`^${r.base.replaceAll("/", "\\/")}\\?s=${r.traceId}#devframe_otp=\\w+$`)
        );
      }
      expect(s2.output().stderr).not.toContain("ExperimentalWarning");
      expect((await fetch(r.base)).status).toBe(200);
      const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}';
      expect(
        (await fetch(`${r.base}__mcp`, { method: "POST", headers: { "content-type": "application/json" }, body }))
          .status
      ).not.toBe(200);
    } finally {
      await s2.stop();
    }

    const busy = createServer();
    await new Promise<void>((r) => busy.listen(0, "127.0.0.1", () => r()));
    const busyPort = portOf(busy);
    try {
      const res = await runCli(["--host", "127.0.0.1", "--port", String(busyPort), "--no-open"], "busy");
      expect(res.code).toBe(1);
      expect(res.stderr).toContain(`Port ${busyPort} is already in use.`);
      expect(`${res.stdout}${res.stderr}`).not.toContain("\n    at ");
    } finally {
      await new Promise<void>((r) => busy.close(() => r()));
    }

    const pickLog = openLog("s16");
    const ptyOpts = { name: "xterm-256color", cols: 120, rows: 40, cwd: ctx.installDir, env: smokeEnv(ctx, pickLog) };
    const term = spawnPty(ctx.node, [ctx.bin, "--pick", "--port", "0", ...openArgs], ptyOpts);
    let screen = "";
    term.onData((d) => (screen += d));
    const exited = new Promise<void>((r) => term.onExit(() => r()));
    const visible = () => stripVTControlCharacters(screen);
    try {
      await waitFor("picker list", () => visible().includes("Pick a session") && visible().includes("Ask the helper"));
      const at = screen.length;
      term.write("helper");
      const filtered = () => /Search: helper\S* \(1 match\)/.test(stripVTControlCharacters(screen.slice(at)));
      await waitFor("filtered picker", filtered);
      term.write("\r");
      await waitFor("Ready box", () => readyUrl(screen) !== undefined && openSeen(pickLog));
      const r = readyUrl(screen)!;
      if (fakeOpener) {
        expect(openedUrls(pickLog)[0]).toContain(`?s=${r.traceId}#devframe_otp=`);
      }
      if (process.platform !== "win32") {
        expect(screen).toContain(`\u001B]8;;${r.base}#/s/${r.traceId}\u001B\\`);
      }
    } finally {
      term.kill(process.platform === "win32" ? undefined : "SIGTERM");
      await exited;
    }
  });
});

describe.skipIf(cannotLock)("#171: unreadable agent session folder", () => {
  const [locked, servers]: [string[], Server[]] = [[], []];
  const launch = (where: CliHome, args: string[], input = false) => {
    const env = smokeEnv(where, openLog(`u-${servers.length}`));
    const s = start(ctx.node, [ctx.bin, ...args], { cwd: ctx.installDir, env, input });
    servers.push(s);
    return s;
  };

  afterAll(async () => {
    try {
      await Promise.allSettled(locked.map((dir) => chmod(dir, 0o700)));
    } finally {
      for (const s of servers) {
        await s.stop();
      }
    }
  });

  it("dev server and mcp warn with redacted path on stat/scandir errors and serve readable agents", async () => {
    const cases: ["home" | "root", "stat" | "scandir"][] = [
      ["home", "stat"],
      ["root", "scandir"]
    ];
    for (const [name, sc] of cases) {
      const home = join(ctx.root, `unreadable-${name}`);
      const projects = join(home, ".claude/projects");
      await mkdir(projects, { recursive: true });
      const grok = join(repo, "fixtures/sessions/grok/conformance/plain");
      await cp(grok, join(home, ".grok/sessions/plain"), { recursive: true });
      const dir = name === "home" ? join(home, ".claude") : projects;
      await chmod(dir, 0o000);
      locked.push(dir);
      const cache = join(ctx.root, `unreadable-${name}-cache`);
      const cliHome: CliHome = { home, cache, fakeBin: ctx.fakeBin, node: ctx.node };
      const warn = `Session folder unreadable: Claude Code ~/.claude/projects (EACCES: permission denied, ${sc} '~/.claude/projects'); its sessions could not be read.`;
      const dev = launch(cliHome, ["--no-open", "--no-index", "--port", "0"]);
      const ok = () => dev.output().stdout.includes("/__estela/#/\n") && dev.output().stderr.includes(warn);
      await waitFor(`${sc} warning`, ok);
      expect(dev.output().stdout).toContain("Claude Code: 0 files, could not read ~/.claude/projects\n");
      expect(`${dev.output().stdout}${dev.output().stderr}`).not.toContain(home);
      if (name === "home") {
        const mcp = launch(cliHome, ["mcp"], true);
        const mcpWarn = "session folder unreadable: Claude Code ~/.claude/projects";
        await waitFor("MCP warning", () => mcp.output().stderr.includes(mcpWarn));
        expect(mcp.output().stdout).toBe("");
        const client = mcpClient(mcp);
        await client.initialize();
        const listed = await client.call("estela_list_sessions", { agent: "grok" });
        expect(z.parse(sessions, JSON.parse(listed.text)).sessions).toMatchObject([{ agent: "grok" }]);
        expectCleanOutput(client.lines(), mcp.output().stderr);
        expect(`${mcp.output().stdout}${mcp.output().stderr}`).not.toContain(home);
      }
    }
  });
});
