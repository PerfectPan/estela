import { homedir as homeDir } from "node:os";
import { stripVTControlCharacters } from "node:util";
import { errorMessage, oneLine, serverRedaction } from "@rivus/estela-server";
import * as z from "zod/mini";

const SESSION_FIX = "Pass a canonical Estela JSON file, or a session path a registered agent adapter accepts.";
const UNKNOWN_FORMAT_FIX =
  "Update Estela (npx @rivus/estela@latest), or report the agent name, version, and reason line at https://github.com/PerfectPan/estela/issues/new/choose.";

/** Lazily initialized so `--help` and `--version` still work when `homedir()` throws. */
let homeRedaction: ReturnType<typeof serverRedaction> | undefined;
const redactHome = (text: string): string => (homeRedaction ??= serverRedaction(homeDir())).text(text);

const errorShapeSchema = z.object({
  code: z.optional(z.string()),
  syscall: z.optional(z.string()),
  cause: z.optional(z.unknown())
});

export const sanitizeInline = (text: string): string => oneLine(stripVTControlCharacters(text));
const sanitizeLines = (text: string): string =>
  stripVTControlCharacters(text)
    .replace(/\p{Cf}+/gu, "")
    .split("\n")
    .map((l) => l.replace(/\p{Cc}+/gu, " ").trimEnd())
    .join("\n");

function errorChain(error: unknown): z.output<typeof errorShapeSchema>[] {
  const chain: z.output<typeof errorShapeSchema>[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 3; depth += 1) {
    const parsed = errorShapeSchema.safeParse(current);
    if (!parsed.success) {
      break;
    }
    chain.push(parsed.data);
    if (parsed.data.cause === undefined) {
      break;
    }
    current = parsed.data.cause;
  }
  return chain;
}

/** True when `error` is a bind/listen failure (including DevFrame `DF0052`). */
export const isListenFailure = (error: unknown): boolean =>
  errorChain(error).some((e) => e.code === "DF0052" || e.syscall === "listen" || e.syscall === "getaddrinfo");

function listenMessage(host: string, port: number | undefined, cause: unknown): [string, string] {
  const code = errorChain(cause).find((e) => e.code && e.code !== "DF0052")?.code;
  if (code === "EADDRINUSE" && port !== undefined) {
    return [
      `Port ${port} is already in use.`,
      `Stop the process using port ${port}, or pass --port with a free port (or omit --port).`
    ];
  }
  if (code === "EACCES" && port !== undefined) {
    return [
      `Permission denied listening on ${sanitizeInline(host)}:${port}.`,
      "Choose a port above 1024, or omit --port."
    ];
  }
  if (code === "EADDRNOTAVAIL" || code === "ENOTFOUND") {
    return [
      `Cannot listen on host ${sanitizeInline(host)}: ${sanitizeInline(errorMessage(cause))}.`,
      "Pass a local address such as localhost or 127.0.0.1 with --host."
    ];
  }
  return [
    `Could not start server: ${sanitizeInline(errorMessage(cause))}`,
    "Check --host and --port, or omit --port to let Estela pick a free port."
  ];
}

export type CliFailure =
  | { kind: "usage"; detail: string }
  | { kind: "session"; action: "load" | "build" | "export"; label: string; cause: unknown }
  | { kind: "output"; action: "build" | "export"; cause: unknown }
  | { kind: "listen"; host: string; port: number | undefined; cause: unknown }
  | { kind: "index"; cause: unknown }
  | { kind: "no-sessions" }
  | { kind: "cancelled" };

export class CliError extends Error {
  readonly failure: CliFailure;
  constructor(failure: CliFailure) {
    super(`estela: ${failure.kind} failure`);
    this.name = "CliError";
    this.failure = failure;
  }
}

export type FailureReport =
  | { kind: "silent"; exitCode: number }
  | { kind: "message"; cause: string; fix: string; exitCode: number };

const msg = (cause: string, fix: string): FailureReport => ({ kind: "message", cause, fix, exitCode: 1 });

export function failureReport(failure: CliFailure): FailureReport {
  switch (failure.kind) {
    case "usage":
      return msg(sanitizeLines(failure.detail), "Run estela --help for usage.");
    case "session": {
      const detail = sanitizeInline(errorMessage(failure.cause));
      return msg(
        `Could not ${failure.action} ${sanitizeInline(failure.label)}: ${detail}`,
        detail.includes("unknown format generation") ? UNKNOWN_FORMAT_FIX : SESSION_FIX
      );
    }
    case "output":
      return msg(
        `Could not write ${failure.action} output: ${sanitizeInline(errorMessage(failure.cause))}`,
        failure.action === "build"
          ? "Pass an empty directory or an earlier Estela report directory with --out-dir."
          : "Pass a different path with --out, or remove the blocking symlink."
      );
    case "listen":
      return msg(...listenMessage(failure.host, failure.port, failure.cause));
    case "index":
      return msg(
        `Could not index sessions: ${sanitizeInline(redactHome(errorMessage(failure.cause)))}`,
        "Check the agent session directories, or pass --no-index."
      );
    case "no-sessions":
      return msg("No sessions to pick.", SESSION_FIX);
    case "cancelled":
      return { kind: "silent", exitCode: 1 };
  }
}
