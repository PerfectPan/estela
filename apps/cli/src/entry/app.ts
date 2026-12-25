import type { IntentsOf, Literal } from "@bomb.sh/router";
import type { SessionTarget } from "@rivus/agent-kit/transcript";
import { homedir as homeDir } from "node:os";
import { resolve } from "node:path";
import process from "node:process";
import { parse, printErrors } from "@bomb.sh/router";
import { parseSessionTarget } from "@rivus/estela-server";
import pkg from "../../package.json" with { type: "json" };
import { demoFixturePath } from "../server.ts";
import { generateMcpToken, runDev, type DevInput } from "./commands/dev.ts";
import { runBuild, runExport, runMcp } from "./commands/subcommands.ts";
import { CliError, failureReport, type CliFailure } from "./failure.ts";
import { isLoopbackHost } from "./host.ts";
import { cliRoutes, helpText, versionText, type CliRoutes } from "./routes.ts";
import { installPlainFilter, sayError } from "./ui/terminal.ts";

type Execute = Extract<IntentsOf<CliRoutes>, { method: "execute" }>;

const routes = cliRoutes(pkg.version);
const usage = (detail: string): CliError => new CliError({ kind: "usage", detail });
const targetOf = (input: string): SessionTarget => {
  const t = parseSessionTarget(input);
  return { ...t, path: resolve(t.path) };
};
const envSession = (): string | undefined => process.env.ESTELA_PATH || undefined;
const envRedacts = (): boolean => process.env.ESTELA_REDACT !== "0";
const oneSession = (s: string | undefined): SessionTarget => targetOf(s ?? envSession() ?? demoFixturePath());

function mcpTokenFromEnv(): string | undefined {
  const token = process.env.ESTELA_MCP_TOKEN || undefined;
  if (token !== undefined && !/^[\x21-\x7e]+$/.test(token)) {
    throw usage("ESTELA_MCP_TOKEN must be visible ASCII characters without spaces");
  }
  return token;
}

function sessionOf(argument: string | undefined, literals: Iterable<Literal>): string | undefined {
  const given = [...(argument === undefined ? [] : [argument]), ...Array.from(literals, (l) => l.text)];
  if (given.length > 1) {
    throw usage(`unexpected: \`${given[1]}\``);
  }
  return given[0];
}

const devDefaults: Readonly<Record<string, unknown>> = (() => {
  const bare = parse(routes, { argv: [] });
  if (!bare.ok || bare.method !== "execute" || bare.route !== "/") {
    throw new Error("estela: the dev server route must run with no arguments");
  }
  return bare.model;
})();

function commandOf(intent: Execute): () => Promise<void> {
  if (intent.route !== "/" && Object.entries(intent.models["/"]).some(([k, v]) => v !== devDefaults[k])) {
    throw usage(`put the session and options after \`${intent.path.join(" ")}\``);
  }
  const session = sessionOf(intent.model.session, intent.literals);
  switch (intent.route) {
    case "/": {
      const m = intent.model;
      const pick = m.pick === true;
      const host = m.host ?? "localhost";
      const auth = m.auth !== false;
      const checks: [boolean, string][] = [
        [pick && session !== undefined, "--pick cannot be used with a session path"],
        [pick && !process.stdin.isTTY, "--pick needs an interactive terminal"],
        [!auth && !isLoopbackHost(host), "--no-auth cannot be used with a non-loopback --host"],
        [m.mcp === true && !isLoopbackHost(host), "--mcp cannot be used with a non-loopback --host"]
      ];
      for (const [bad, detail] of checks) {
        if (bad) {
          throw usage(detail);
        }
      }
      const launchLabel = pick ? undefined : (session ?? envSession());
      const envToken = m.mcp === true ? mcpTokenFromEnv() : undefined;
      const devInput: DevInput = {
        initial: pick
          ? { kind: "pick" }
          : launchLabel !== undefined
            ? { kind: "launch", target: targetOf(launchLabel), label: launchLabel }
            : { kind: "browser" },
        port: m.port,
        host,
        open: m.open !== false,
        auth,
        mcp:
          m.mcp === true
            ? {
                enabled: true,
                token:
                  envToken !== undefined
                    ? { source: "env", value: envToken }
                    : { source: "generated", value: generateMcpToken() }
              }
            : { enabled: false },
        index: m.index === false ? { enabled: false } : { enabled: true, contentIndex: m.contentIndex !== false },
        redacts: envRedacts()
      };
      return () => runDev(devInput, pkg.version);
    }
    case "/build":
      return () => runBuild({ target: oneSession(session), outDir: intent.model.outDir ?? "dist-static" }, pkg.version);
    case "/mcp": {
      const named = session ?? envSession();
      return () =>
        runMcp(
          named !== undefined
            ? { mode: "session", target: targetOf(named) }
            : { mode: "catalog", index: intent.model.index !== false }
        );
    }
    case "/export-atif":
    case "/export-otlp":
      return () =>
        runExport({
          target: oneSession(session),
          format: intent.route === "/export-atif" ? "atif" : "otlp",
          out: intent.model.out,
          redacts: envRedacts()
        });
  }
}

function report(failure: CliFailure, plain: boolean): number {
  const result = failureReport(failure);
  if (result.kind === "message") {
    if (plain) {
      process.stderr.write(`${result.cause}\n${result.fix}\n`);
    } else {
      sayError(result.cause, result.fix);
    }
  }
  return result.exitCode;
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const result = parse(routes, { argv: [...argv] });
  if (!result.ok) {
    return report({ kind: "usage", detail: printErrors(result) }, true);
  }
  if (result.method !== "execute") {
    process.stdout.write(`${result.method === "help" ? helpText(result) : versionText(pkg.version)}\n`);
    return 0;
  }
  let plain = true;
  try {
    const run = commandOf(result);
    plain = result.route === "/mcp";
    installPlainFilter({ stderrOnly: plain, homeDir: homeDir() });
    await run();
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      return report(error.failure, plain);
    }
    throw error;
  }
}
