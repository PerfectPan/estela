import type { SessionCatalog, UnreadableRoot } from "@rivus/estela-server";
import type { Writable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { autocomplete, box, cancel, intro, isCancel, log, outro, spinner, tasks } from "@clack/prompts";
import { redactText } from "@rivus/agent-kit/redact";
import { sanitizeInline } from "../failure.ts";

export const isPlainOutput = (): boolean => !process.stdout.isTTY || process.env.NO_COLOR !== undefined;

// Why: sanitizes untrusted terminal sequences in DevFrame log lines while preserving SGR colors.
// oxlint-disable-next-line no-control-regex
const VT_STRING_SEQ = /(?:\u001b[\]PX^_]|[\u0090\u0098\u009d\u009e\u009f])[\s\S]*?(?:\u0007|\u001b\\|\u009c|$)/g;
// oxlint-disable-next-line no-control-regex
const SGR_SEQ = /(\u001b\[[0-9;]*m)/g;
const UNSAFE_CHARS = /[\p{Cc}&&[^\n]]+|\p{Cf}+/gv;
const OSC8_PROGRAMS = new Set(["iTerm.app", "WezTerm", "vscode", "ghostty", "Apple_Terminal", "Hyper"]);

const keepSgr = (t: string): string =>
  t
    .replace(VT_STRING_SEQ, "")
    .split(SGR_SEQ)
    .map((p, i) => (i % 2 === 1 ? p : stripVTControlCharacters(p).replace(UNSAFE_CHARS, "")))
    .join("");

const mapDevframe = (t: string, fn: (l: string) => string): string =>
  t.includes("[devframe]")
    ? t
        .split("\n")
        .map((l) => (l.includes("[devframe]") ? fn(l) : l))
        .join("\n")
    : t;

type WriteCallback = (error: Error | null | undefined) => void;
type WriteTail = [callback?: WriteCallback] | [encoding: BufferEncoding | null | undefined, callback?: WriteCallback];

function wrap(stream: Writable, strip: boolean, homeDir?: string): void {
  const write = stream.write.bind(stream);
  const clean = (text: string): string => {
    const plain = strip ? stripVTControlCharacters(text) : text;
    const safe =
      plain.includes("auth code") && plain.includes("expires at") ? keepSgr(plain) : mapDevframe(plain, keepSgr);
    return homeDir ? mapDevframe(safe, (l) => redactText(l, { home: homeDir })) : safe;
  };
  const touched = (chunk: Uint8Array): boolean => {
    if (strip && chunk.includes(0x1b)) {
      return true;
    }
    const buf = Buffer.from(chunk);
    return buf.includes("[devframe]") || (buf.includes("auth code") && buf.includes("expires at"));
  };
  stream.write = (chunk: string | Uint8Array, ...tail: WriteTail): boolean => {
    // Known-union narrowing over Writable.write's two overloads.
    const [first, second] = tail;
    const cb = typeof first === "function" ? first : second;
    const enc = typeof first === "string" ? first : undefined;
    if (typeof chunk !== "string" && touched(chunk)) {
      const text = clean(Buffer.from(chunk).toString("utf8"));
      return cb ? write(text, cb) : write(text);
    }
    const out = typeof chunk === "string" ? clean(chunk) : chunk;
    return enc ? write(out, enc, cb) : cb ? write(out, cb) : write(out);
  };
}

export function installPlainFilter(options?: { stderrOnly?: boolean; homeDir?: string }): void {
  if (options?.stderrOnly) {
    wrap(process.stderr, true, options.homeDir);
    return;
  }
  const strip = isPlainOutput();
  wrap(process.stdout, strip, options?.homeDir);
  wrap(process.stderr, strip, options?.homeDir);
}

const supportsOsc8 = (): boolean =>
  Boolean(process.stdout.isTTY) &&
  process.env.TERM !== "dumb" &&
  (OSC8_PROGRAMS.has(process.env.TERM_PROGRAM ?? "") ||
    Boolean(process.env.WT_SESSION || process.env.KONSOLE_VERSION || process.env.VTE_VERSION) ||
    /^(xterm|screen|tmux|alacritty|kitty)/.test(process.env.TERM ?? ""));

const say = (text: string, fancy: (t: string) => void, err = false): void => {
  if (isPlainOutput()) {
    (err ? process.stderr : process.stdout).write(`${text}\n`);
  } else {
    fancy(text);
  }
};

export const sayStart = (version: string): void => say(`estela ${version}`, intro);
export const sayWarning = (text: string): void => say(text, log.warn, true);
export const sayError = (cause: string, fix: string): void => say(`${cause}\n${fix}`, log.error, true);
export const sayMcpRoute = (url: string, token: string | undefined): void =>
  say(`MCP: ${url}\nMCP header: Authorization: Bearer ${token ?? "$ESTELA_MCP_TOKEN"}`, log.info);
export const sayMcpReady = (name: string, transport: string): void =>
  void process.stderr.write(`[devframe] "${name}" MCP server ready (${transport})\n`);
export const sayStoreWarning = (line: string): void => void process.stderr.write(`estela: ${line}\n`);
export const sayWrote = (path: string): void => void process.stdout.write(`Wrote ${path}\n`);

export function startLoad(): { stop: (events: number) => void; cancel: () => void } {
  if (isPlainOutput()) {
    return { stop: (n) => void process.stdout.write(`Loaded ${n} events\n`), cancel() {} };
  }
  const spin = spinner();
  spin.start("Loading session");
  return { stop: (n) => spin.stop(`Loaded ${n} events`), cancel: () => spin.cancel("Loading failed") };
}

export async function sayBuild(
  version: string,
  steps: { load: () => Promise<string>; redact: () => Promise<string>; write: () => Promise<string> }
): Promise<void> {
  const list = [
    ["Load", steps.load],
    ["Redact", steps.redact],
    ["Write", steps.write]
  ] as const;
  if (isPlainOutput()) {
    process.stdout.write(`estela ${version}\n`);
    for (const [title, fn] of list) {
      process.stdout.write(`${title}: ${await fn()}\n`);
    }
    return;
  }
  intro(`estela ${version}`);
  await tasks(list.map(([title, fn]) => ({ title, task: async () => fn() })));
  outro("Done");
}

export function sayReady(url: string): void {
  if (isPlainOutput()) {
    process.stdout.write(`Ready: ${url}\n`);
    return;
  }
  try {
    if (process.stdout.columns >= url.length + 9) {
      box(supportsOsc8() ? `\u001B]8;;${url}\u001B\\${url}\u001B]8;;\u001B\\` : url, "Ready", { width: "auto" });
    } else {
      log.success(`Ready: ${url}`);
    }
    outro("Ready");
  } catch {
    process.stdout.write(`Ready: ${url}\n`);
  }
}

export async function pickSession(options: { value: string; label: string }[]): Promise<string | undefined> {
  const choice = await autocomplete({ message: "Pick a session", options });
  if (isCancel(choice)) {
    cancel("Cancelled");
    return undefined;
  }
  return choice;
}

export function unreadableRootLine(root: UnreadableRoot): string {
  const fix =
    root.code === "EACCES" || root.code === "EPERM"
      ? "Check that your user has read permission (r) on this folder and enter permission (x) on it and on the folders above it."
      : "Check that this folder can be reached.";
  return `${sanitizeInline(root.displayName)} ${sanitizeInline(root.path)} (${sanitizeInline(root.reason)}); its sessions could not be read. ${fix}`;
}

export function sayUnreadableRoots(
  catalog: Pick<SessionCatalog, "startedFromIndex" | "unreadableRoots" | "discovered">,
  onRoot: (root: UnreadableRoot) => void
): void {
  const warn = (): void => {
    for (const root of catalog.unreadableRoots) {
      onRoot(root);
    }
  };
  if (catalog.startedFromIndex) {
    void catalog.discovered().then(warn, warn);
  } else {
    warn();
  }
}
