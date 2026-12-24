import {
  argument,
  command,
  description,
  name,
  option,
  printHelp,
  schema,
  toggle,
  version,
  type Help,
  type RoutePath
} from "@bomb.sh/router";
import * as z from "zod/mini";

const PROGRAM = "estela";
const PORT_RANGE = "expected a port number from 0 to 65535";
const ONE_SESSION = "ESTELA_PATH, else the bundled demo trace";
const nonEmpty = z.string().check(z.minLength(1, "expected a value"));
const outputPath = z.string().check(
  z.minLength(1, "expected a value"),
  z.refine((value) => value !== "-", "expected a path; writing to stdout (-) is not supported")
);
const port = z.int(PORT_RANGE).check(z.gte(0, PORT_RANGE), z.lte(65535, PORT_RANGE));
const tristate = z.optional(z.boolean());

const sessionArg = (fallback: string) =>
  argument(
    name("session"),
    description(`A session file, path#sessionId, or canonical Estela JSON (default: ${fallback})`),
    schema(z.optional(nonEmpty))
  );
const tog = <const N extends string>(n: N, desc: string) => toggle(name(n), description(desc), schema(tristate));
const indexToggle = () => tog("index", "Read and write the session index (default: on)");
const exportCommand = <const N extends string>(cmdName: N, desc: string, ext: string, ver: string) =>
  command(
    name(cmdName),
    description(desc),
    version(ver),
    sessionArg(ONE_SESSION),
    option(
      name("out"),
      description(`Output file (default: estela-<session>.${ext}.json)`),
      schema(z.optional(outputPath))
    )
  );

/**
 * Every CLI entry point. Dev server options stay `undefined` when omitted (tristate toggles) so `app.ts`
 * can detect dev options placed before a subcommand name.
 */
export function cliRoutes(packageVersion: string) {
  return command(
    name(PROGRAM),
    description("Inspect agent sessions in the browser: one session, or every session the agents keep."),
    version(packageVersion),
    sessionArg("ESTELA_PATH"),
    option(
      name("port"),
      description("Port to listen on; 0 picks a free one (default: 7392 or the next free port)"),
      schema(z.optional(port))
    ),
    option(
      name("host"),
      description("Host to bind to (default: localhost; write --host=<name> when the name is also a command)"),
      schema(z.optional(nonEmpty))
    ),
    tog("open", "Open the browser once the server is ready (default: on)"),
    tog("auth", "Gate the browser with a one-time code (default: on)"),
    tog(
      "mcp",
      "Also serve the MCP tools over HTTP at /__estela/__mcp, gated by the bearer token printed at startup or ESTELA_MCP_TOKEN (default: off)"
    ),
    tog("pick", "Pick a session in the terminal"),
    indexToggle(),
    tog(
      "contentIndex",
      "Index redacted replies, reasoning and tool results on browser search (default: on with --index)"
    ),
    command(
      name("build"),
      description("Write a redacted report of one session as a single index.html"),
      version(packageVersion),
      sessionArg(ONE_SESSION),
      option(name("outDir"), description("Output directory (default: dist-static)"), schema(z.optional(outputPath)))
    ),
    command(
      name("mcp"),
      description("Serve MCP tools over stdio: every discovered session, or the one session given"),
      version(packageVersion),
      sessionArg("ESTELA_PATH, else every discovered session"),
      indexToggle()
    ),
    exportCommand("export-atif", "Write one session as an ATIF v1.8 trajectory", "atif", packageVersion),
    exportCommand("export-otlp", "Write one session as an OTLP/JSON trace request", "otlp", packageVersion)
  );
}

export type CliRoutes = ReturnType<typeof cliRoutes>;

export function helpText(intent: Help<RoutePath>): string {
  const cmd = [PROGRAM, ...intent.path].join(" ");
  const usage =
    intent.path.length === 0
      ? [`${cmd} [OPTIONS] [SESSION]`, `${cmd} <COMMAND> [OPTIONS] [SESSION]`]
      : [`${cmd} [OPTIONS] [SESSION]`];
  return printHelp({ ...intent, path: [], definition: { ...intent.definition, name: cmd } })
    .replace(/^Usage:\n.*$/m, ["Usage:", ...usage.map((line) => `  ${line}`)].join("\n"))
    .replaceAll("<SESSION>", "[SESSION]");
}

export const versionText = (packageVersion: string): string => `${PROGRAM} ${packageVersion}`;
