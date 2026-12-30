import {
  isSessionHead,
  sessionAdapterHome,
  type SessionAdapter,
  type SessionAdapters,
  type SessionHead,
  type SessionListError,
  type SessionRef
} from "@rivus/agent-kit/sessions";
import type { ListSessionsQuery, SessionError, SessionListRow, SessionRowCost } from "@rivus/estela-core";
import type { IndexCost, IndexHead, IndexRow, StoredSummary } from "../index/index.ts";
import type { ShellPlatform } from "../sessions/load.ts";
import type { Redactor } from "../sessions/redaction.ts";
import { summarizeSession } from "@rivus/agent-kit/transcript";
import { compact, cutUtf16, priceRequestUsage, snapshotPricing, summaryOf } from "@rivus/estela-kernel";
import { PROMPT_CHARS, PROMPT_LIMIT } from "../index/index.ts";
import { adapterDisplayName, keepsSessionsInDatabase, sessionProviders } from "../sessions/adapters.ts";
import { errnoCode, errorMessage, listError, loadFailure } from "../sessions/read-failure.ts";
import { oneLine, projectName, sessionTargetLabel, toKitPath, traceIdOf } from "../sessions/target.ts";

type LiveRowBase = {
  traceId: string;
  target: SessionRef;
  size: number;
  mtimeMs: number;
  title?: string;
  project?: string;
  cwd?: string;
  rawCwd?: string;
  startedAt?: number;
  lastActiveAt: number;
  firstPrompt?: string;
  revision: number;
};
export type LiveRow = LiveRowBase &
  ({ state: "pending" } | { state: "failed"; error: SessionError } | { state: "ready"; summary: StoredSummary });
export type SessionQuery = ListSessionsQuery & { cwd?: string; promptsOnly?: true };
export type SummarizeResult =
  | { ok: true; summary: StoredSummary; prompts: string[] }
  | { ok: false; error: SessionError };
export type AgentState = {
  adapter: SessionAdapter;
  read: number;
  total?: number;
  done: boolean;
  found: string[];
  missing: string[];
  unreadable: { path: string; message: string; code: string | undefined }[];
};
export type UnreadableRoot = {
  agent: string;
  displayName: string;
  path: string;
  reason: string;
  code: string | undefined;
};
export type AgentProgress =
  | { done: false; name: string; read: number; total?: number }
  | { done: true; name: string; read: number; total?: number; checked?: string; unreadable?: string };

const LIST_PROMPT_CHARS = 400;
const FALLBACK_TITLE_CHARS = 120;
const STAT_BATCH = 64;
const pad = (v: number): string => String(v).padStart(2, "0");
const same = (t: string): string => t;
const rowCostOf = (c: IndexCost | undefined): SessionRowCost | undefined =>
  !c || c.status === "no-usage"
    ? undefined
    : c.status === "priced"
      ? { status: "priced", usd: c.usd, unpricedRequests: c.unpriced }
      : { status: "none", unpricedRequests: c.unpriced };
const scaledShape = (shape: readonly number[] | undefined): number[] | undefined => {
  if (!shape?.length) {
    return undefined;
  }
  const max = Math.max(...shape);
  return shape.map((v) => (max > 0 ? Math.round((v / max) * 100) : 0));
};
export const currentSummary = (summary: StoredSummary | undefined): StoredSummary | undefined =>
  summary?.cost?.prices === snapshotPricing().version ? summary : undefined;

export function withinDirectory(
  cwd: string | undefined,
  directory: string,
  homes: readonly string[],
  platform: NodeJS.Platform
): boolean {
  if (!cwd || !directory) {
    return false;
  }
  const fold = (p: string): string =>
    platform === "win32" ? toKitPath(p, platform).toLowerCase() : toKitPath(p, platform);
  const strip = (p: string): string => p.replace(/\/+$/, "");
  const asked = fold(directory);
  const rest = asked === "~" ? "" : /^~\/(.*)$/.exec(asked)?.[1];
  const seps = platform === "win32" ? /[/\\]+$/ : /\/+$/;
  const roots = rest === undefined ? [asked] : homes.map((h) => `${h.replace(seps, "")}${rest ? `/${rest}` : ""}`);
  const recorded = strip(fold(cwd));
  return roots.some((p) => {
    const root = strip(fold(p));
    return recorded === root || recorded.startsWith(root === "" ? "/" : `${root}/`);
  });
}

export function publicRow(row: LiveRow, redact: Redactor): SessionListRow {
  const prompt = row.firstPrompt ? redact(row.firstPrompt) : undefined;
  const head = compact({
    traceId: row.traceId,
    agent: row.target.agent,
    lastActiveAt: row.lastActiveAt,
    sizeBytes: row.size,
    title: row.title ? redact(row.title) : undefined,
    project: row.project ? redact(row.project) : undefined,
    cwd: row.cwd,
    startedAt: row.startedAt,
    firstPrompt: prompt && prompt.length > LIST_PROMPT_CHARS ? `${prompt.slice(0, LIST_PROMPT_CHARS)}…` : prompt
  });
  if (row.state !== "ready") {
    return row.state === "pending" ? { ...head, state: "pending" } : { ...head, state: "failed", error: row.error };
  }
  const { contextShape, cost, ...numbers } = row.summary;
  return {
    ...head,
    ...numbers,
    ...compact({ shape: scaledShape(contextShape), cost: rowCostOf(cost) }),
    state: "ready"
  };
}

function listCost(requestUsage: Parameters<typeof priceRequestUsage>[0] | undefined): IndexCost {
  const { pricing, version } = snapshotPricing();
  if (requestUsage === undefined) {
    return { status: "no-usage", prices: version };
  }
  const total = priceRequestUsage(requestUsage, pricing);
  const unpriced = total.requests - total.priced;
  return total.status === "priced"
    ? { status: "priced", prices: version, usd: total.usd, unpriced }
    : { status: "none", prices: version, unpriced };
}

export async function summarizeRow(
  platform: ShellPlatform,
  adapters: SessionAdapters | undefined,
  target: SessionRef,
  redact: Redactor
): Promise<SummarizeResult> {
  const res = await summarizeSession(platform, target, {
    ...(adapters ? { providers: sessionProviders(adapters) } : {}),
    prompts: { limit: PROMPT_LIMIT, maxChars: PROMPT_CHARS },
    requestUsage: true
  });
  return !res.ok
    ? { ok: false, error: loadFailure(res.error, redact, sessionTargetLabel(target), target.path) }
    : {
        ok: true,
        summary: { ...summaryOf(res.value), cost: listCost(res.value.requestUsage) },
        prompts: (res.value.prompts ?? []).map((p) => p.text)
      };
}

export function activityLabel(ts: number): string {
  if (!ts) {
    return "";
  }
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const headFields = (h: Pick<SessionHead, "title" | "cwd" | "startedAt" | "firstPrompt">, redact: Redactor) =>
  compact({
    title: h.title || undefined,
    project: projectName(h.cwd),
    cwd: h.cwd ? redact(h.cwd) : undefined,
    rawCwd: h.cwd || undefined,
    startedAt: h.startedAt,
    firstPrompt: h.firstPrompt || undefined
  });

const rowFromHead = (
  target: SessionRef,
  head: SessionHead,
  info: { size: number; mtimeMs: number },
  redact: Redactor,
  shared = false,
  key = info
): LiveRow => ({
  ...headFields(head, redact),
  traceId: traceIdOf(
    shared || keepsSessionsInDatabase(target.agent) ? target : { agent: target.agent, path: target.path }
  ),
  target,
  size: key.size,
  mtimeMs: key.mtimeMs,
  lastActiveAt: head.lastActiveAt,
  state: "pending",
  revision: 0
});

export function rowFromIndex(s: IndexRow, redact: Redactor): LiveRow {
  const target: SessionRef = { agent: s.agent, path: s.path, ...(s.sessionId ? { sessionId: s.sessionId } : {}) };
  const base: LiveRowBase = {
    ...headFields(s, redact),
    traceId: s.traceId,
    target,
    size: s.size,
    mtimeMs: s.mtimeMs,
    lastActiveAt: s.lastActiveAt ?? s.mtimeMs,
    revision: 0
  };
  const summary = currentSummary(s.summary);
  return summary ? { ...base, state: "ready", summary } : { ...base, state: "pending" };
}

const errorRow = (target: SessionRef, error: SessionError, mtimeMs: number): LiveRow => ({
  traceId: traceIdOf({ agent: target.agent, path: target.path }),
  target,
  size: 0,
  mtimeMs,
  lastActiveAt: mtimeMs,
  state: "failed",
  error,
  revision: 0
});

export const indexHeadOf = (row: LiveRow): IndexHead =>
  compact({
    traceId: row.traceId,
    agent: row.target.agent,
    path: row.target.path,
    size: row.size,
    mtimeMs: row.mtimeMs,
    lastActiveAt: row.lastActiveAt,
    sessionId: row.target.sessionId || undefined,
    title: row.title || undefined,
    cwd: row.rawCwd || undefined,
    startedAt: row.startedAt,
    firstPrompt: row.firstPrompt || undefined
  });

export const sameRow = (a: LiveRow, b: LiveRow): boolean =>
  JSON.stringify(publicRow(a, same)) === JSON.stringify(publicRow(b, same));

export function withPromptFallback(row: LiveRow, prompts: readonly string[]): LiveRow {
  const hasPrompt = Boolean(row.firstPrompt?.trim());
  const hasTitle = Boolean(row.title?.trim());
  if (hasPrompt && hasTitle) {
    return row;
  }
  const prompt = prompts.find((p) => p.trim().length > 0) ?? (hasPrompt ? row.firstPrompt : undefined);
  if (!prompt) {
    return row;
  }
  const firstPrompt = hasPrompt ? row.firstPrompt : prompt;
  const title = hasTitle ? row.title : cutUtf16(oneLine(prompt), FALLBACK_TITLE_CHARS) || undefined;
  return { ...row, ...compact({ firstPrompt, title }) };
}

export function carryRowFallback(row: LiveRow, old: LiveRow | undefined): LiveRow {
  if (!old || old.size !== row.size || old.mtimeMs !== row.mtimeMs) {
    return row;
  }
  return {
    ...row,
    ...compact({
      title: row.title?.trim() ? row.title : old.title,
      firstPrompt: row.firstPrompt?.trim() ? row.firstPrompt : old.firstPrompt
    })
  };
}

export const agentState = (adapter: SessionAdapter): AgentState => ({
  adapter,
  read: 0,
  done: false,
  found: [],
  missing: [],
  unreadable: []
});

export const progressOf = (states: readonly AgentState[], redact: Redactor): AgentProgress[] =>
  states.map((s) => {
    const base = compact({ name: adapterDisplayName(s.adapter), read: s.read, total: s.total });
    if (!s.done) {
      return { ...base, done: false };
    }
    const checked = s.found.length ? undefined : s.missing.map(redact).join(", ") || undefined;
    const unreadable = s.unreadable.length ? s.unreadable.map((r) => redact(r.path)).join(", ") : undefined;
    return { ...base, done: true, ...compact({ checked, unreadable }) };
  });

export async function discoverRows(
  states: readonly AgentState[],
  platform: ShellPlatform,
  redact: Redactor,
  report: () => void
): Promise<Map<string, LiveRow>> {
  const rows = new Map<string, LiveRow>();
  const add = (row: LiveRow) => {
    if (!rows.has(row.traceId)) {
      rows.set(row.traceId, row);
    }
  };
  const statOf = (path: string) => platform.fs.stat(path, { followSymlinks: true });
  let failure: { reason: unknown } | undefined;
  await Promise.all(
    states.map((state) =>
      (async () => {
        const heads: SessionHead[] = [];
        const failed: { target: SessionRef; error: SessionListError; mtimeMs?: number }[] = [];
        const home = sessionAdapterHome(state.adapter, { env: platform.env, home: platform.home });
        const tick = () => {
          state.read += 1;
          report();
        };
        const rootUnreadable = (root: string, message: string, code: string | undefined) => {
          if (!state.unreadable.some((k) => k.path === root)) {
            state.unreadable.push({ path: root, message, code });
          }
        };
        const rootFailure = (root: string, message: string) => ({
          target: { agent: state.adapter.agent, path: root },
          error: { _tag: "ReadFailed" as const, path: root, message }
        });
        for (const root of state.adapter.roots(home)) {
          let info: Awaited<ReturnType<typeof statOf>>;
          try {
            info = await statOf(root);
          } catch (error) {
            const msg = errorMessage(error);
            rootUnreadable(root, msg, errnoCode(error));
            failed.push(rootFailure(root, msg));
            continue;
          }
          if (info?.kind !== "dir") {
            state.missing.push(root);
            continue;
          }
          state.found.push(root);
          try {
            const onTotal = (files: number) => {
              state.total = (state.total ?? 0) + files;
              report();
            };
            const recordReadFailure = async (target: SessionRef, error: SessionListError & { _tag: "ReadFailed" }) => {
              if (target.path === root) {
                rootUnreadable(root, error.message, errnoCode(error.cause));
              }
              const probed = await statOf(target.path);
              failed.push({ target, error, ...(probed ? { mtimeMs: probed.mtimeMs } : {}) });
              if (probed?.kind !== "dir") {
                tick();
              }
            };
            for await (const item of state.adapter.discover(platform, root, { onTotal })) {
              if (isSessionHead(item)) {
                heads.push(item);
                tick();
              } else if (item.error._tag === "ReadFailed") {
                await recordReadFailure(item.ref, item.error);
              }
            }
          } catch (error) {
            failed.push(rootFailure(root, errorMessage(error)));
          }
        }
        const perFile = new Map<string, number>();
        heads.forEach((h) => perFile.set(h.ref.path, (perFile.get(h.ref.path) ?? 0) + 1));
        const paths = [...perFile.keys()];
        const stats = new Map<string, Awaited<ReturnType<typeof statOf>>>();
        for (let i = 0; i < paths.length; i += STAT_BATCH) {
          const batch = paths.slice(i, i + STAT_BATCH);
          (await Promise.all(batch.map(statOf))).forEach((info, j) => stats.set(batch[j]!, info));
        }
        for (const head of heads) {
          const info = stats.get(head.ref.path);
          if (info?.kind === "file") {
            const key = keepsSessionsInDatabase(state.adapter.agent)
              ? { size: 0, mtimeMs: head.lastActiveAt }
              : undefined;
            add(rowFromHead(head.ref, head, info, redact, (perFile.get(head.ref.path) ?? 0) > 1, key));
          } else {
            add(errorRow(head.ref, { reason: "session file does not exist", file: redact(head.ref.path) }, Date.now()));
          }
        }
        failed.forEach((item) => add(errorRow(item.target, listError(item.error, redact), item.mtimeMs ?? Date.now())));
        state.done = true;
        report();
      })().catch((reason) => {
        failure ??= { reason };
      })
    )
  );
  if (failure) {
    throw failure.reason;
  }
  return rows;
}
