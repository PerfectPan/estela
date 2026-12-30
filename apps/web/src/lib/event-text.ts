import type { EventOf, TraceEvent } from "@rivus/estela-kernel";
import * as z from "zod/mini";
import { translate as t } from "@/i18n/locale.ts";

const [SOURCE_CHARS, OUTPUT_CHARS] = [2_048, 512];
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;
const TARGET_KEYS = [
  "command",
  "cmd",
  "file_path",
  "filePath",
  "path",
  "pattern",
  "query",
  "url",
  "description",
  "prompt"
];
const toolArgs = z.union([z.string(), z.record(z.string(), z.unknown())]);
const targetArg = z.union([z.string(), z.array(z.string())]);
const withMessage = z.object({ message: z.string() });

export const REPORT_ISSUE_URL = "https://github.com/PerfectPan/estela/issues/new/choose";
export const isUnknownFormatGeneration = (reason: string) => reason.includes("unknown format generation");
export const messageOf = (error: unknown) => z.safeParse(withMessage, error).data?.message ?? String(error);
export const escapeBidi = (text: string) =>
  text.replace(BIDI_CONTROLS, (ch) => `<U+${ch.charCodeAt(0).toString(16).toUpperCase()}>`);
export const isShortened = (event: TraceEvent | undefined) => (event?.payload.$truncated?.length ?? 0) > 0;
export const toolName = (event: EventOf<"tool_call">) => escapeBidi(event.payload.name || "tool");
export const exitCode = (result: TraceEvent | undefined) =>
  result?.kind === "tool_result" ? result.payload.exitCode : undefined;

const USER_REQUEST_OPEN = "<USER_REQUEST>";
const USER_REQUEST_CLOSE = "</USER_REQUEST>";

function stripPartialClose(text: string): string {
  const lt = text.lastIndexOf("</");
  if (lt !== -1 && USER_REQUEST_CLOSE.startsWith(text.slice(lt))) {
    return text.slice(0, lt);
  }
  return text;
}

export function unwrapDisplayPrompt(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith(USER_REQUEST_OPEN)) {
    return text;
  }
  const end = trimmed.indexOf(USER_REQUEST_CLOSE, USER_REQUEST_OPEN.length);
  const raw =
    end === -1
      ? stripPartialClose(trimmed.slice(USER_REQUEST_OPEN.length))
      : trimmed.slice(USER_REQUEST_OPEN.length, end);
  const inner = raw.trim();
  return inner || text;
}

export function previewText(text: string): string {
  const source = text.slice(0, SOURCE_CHARS);
  const compact = escapeBidi(source.replace(/\s+/g, " ").trim());
  const preview = compact.slice(0, OUTPUT_CHARS).trimEnd();
  return source.length < text.length || preview.length < compact.length ? `${preview}…` : preview;
}

function previewUnknown(value: unknown): string {
  if (value == null) {
    return "";
  }
  if (typeof value === "string") {
    return previewText(value);
  }
  try {
    return previewText(JSON.stringify(value));
  } catch {
    return "";
  }
}

export function toolTarget(args: unknown): string {
  const parsed = z.safeParse(toolArgs, args).data;
  // Narrowing parsed unions (string | record; string | string[]).
  if (typeof parsed === "string") {
    return previewText(parsed);
  }
  if (parsed) {
    for (const key of TARGET_KEYS) {
      const value = z.safeParse(targetArg, parsed[key]).data;
      if (typeof value === "string") {
        if (value.trim()) {
          return previewText(value);
        }
      } else if (value) {
        return previewText(value.join(" "));
      }
    }
  }
  return previewUnknown(args);
}

export interface RowText {
  text?: string;
  mono?: string;
  muted?: boolean;
}

export function rowText(event: TraceEvent): RowText {
  switch (event.kind) {
    case "tool_call":
      return { text: toolName(event), mono: toolTarget(event.payload.args) };
    case "tool_result":
      return { text: previewUnknown(event.payload.output) };
    case "request": {
      const { model = "", finishReason } = event.payload;
      const fin = finishReason ? t("common.finishReason", { reason: escapeBidi(finishReason) }) : "";
      return { text: [escapeBidi(model), fin].filter(Boolean).join(" · ") };
    }
    case "reasoning":
      return { text: previewText(event.payload.text ?? ""), muted: true };
    case "hook":
      return { text: escapeBidi(event.payload.name || event.payload.event || event.payload.type || "hook") };
    case "compaction":
      return {};
    case "unknown":
      return { text: previewText(event.payload.type) };
    default: {
      const text = event.payload.text;
      return { text: text ? previewText(text) : previewUnknown(event.payload.type ?? event.payload) };
    }
  }
}

export function rowLine(event: TraceEvent): string {
  const text = rowText(event);
  return [text.text, text.mono].filter(Boolean).join("  ");
}

export function pretty(value: unknown): string {
  if (value == null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, (key, inner: unknown) => (key === "$truncated" ? undefined : inner), 2);
  } catch {
    // oxlint-disable-next-line typescript/no-base-to-string
    return String(value);
  }
}
