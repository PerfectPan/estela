import type { SessionListError } from "@rivus/agent-kit/sessions";
import type { LoadTranscriptError } from "@rivus/agent-kit/transcript";
import type { SessionError } from "@rivus/estela-core";
import * as z from "zod/mini";
import type { Redactor } from "./redaction.ts";

const errnoShape = z.object({ code: z.string() });

export const errnoCode = (error: unknown): string | undefined => z.safeParse(errnoShape, error).data?.code;

export function parseReadFailure(message: string, redact: Redactor, fallbackFile?: string): SessionError {
  const match = message.match(/:(\d+): (.*)$/);
  if (!match || match.index == null) {
    return { reason: redact(message), ...(fallbackFile ? { file: redact(fallbackFile) } : {}) };
  }
  const head = message.slice(0, match.index);
  const colon = head.indexOf(": ");
  const file = colon === -1 ? fallbackFile : head.slice(colon + 2);
  return { reason: redact(match[2] || message), line: Number(match[1]), ...(file ? { file: redact(file) } : {}) };
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error && error.cause instanceof Error && error.cause.message
    ? `${error.message}: ${error.cause.message}`
    : error instanceof Error
      ? error.message
      : String(error);

export function loadErrorMessage(error: LoadTranscriptError, targetLabel: string): string {
  switch (error._tag) {
    case "SessionNotFound":
      return `${targetLabel} does not exist`;
    case "NoAdapterAccepted":
      return `No adapter accepted ${targetLabel}`;
    case "UnknownFormatGeneration":
      return `${error.agent}: ${error.file}:${error.line}: unknown format generation`;
    case "ReadFailed":
      return error.message;
    case "CapabilityUnsupported":
      return `no session adapter for ${error.agent}`;
  }
}

export const loadFailure = (
  error: LoadTranscriptError,
  redact: Redactor,
  targetLabel: string,
  fallbackFile?: string
): SessionError =>
  error._tag === "SessionNotFound"
    ? { reason: "session file does not exist", file: redact(fallbackFile ?? targetLabel) }
    : parseReadFailure(loadErrorMessage(error, targetLabel), redact, fallbackFile);

export const listError = (error: SessionListError, redact: Redactor): SessionError =>
  error._tag === "ReadFailed"
    ? parseReadFailure(error.message, redact, error.path)
    : { reason: "session directory does not exist", file: redact(error.path) };
