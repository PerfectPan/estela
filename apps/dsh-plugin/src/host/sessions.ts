import { dirname, join } from "node:path";
import {
  isSafeLaneId,
  type ExpectedFileStamp,
  type ExpectedSnapshot,
  type FileStamp,
  type ResolvedSession
} from "@rivus/estela-core";
import { traceIdOf, type EstelaCore } from "@rivus/estela-server/core";
import * as z from "zod/mini";
import type { ChannelErrorCode } from "../contract/channel.ts";
import { refusal, type HostSessionPersistence, type RpcFailureResult } from "./rpc.ts";
import type { PluginStore } from "./worker/protocol.ts";

const MAX_ISSUED = 16;
const DSH_LOG_RE = /\.jsonl(?:\.zstd?)?$/i;
export const FIXED_FAILURE_MESSAGE = "the session could not be read";
export const STALE_MESSAGE = "the session log changed since it was opened";

const unsupportedSchema = z.object({
  name: z.literal("SessionFormatUnsupportedError"),
  message: z.string(),
  location: z.optional(z.object({ path: z.string() }))
});

type Fs = EstelaCore["platform"]["fs"];
export interface IssuedSession extends ResolvedSession {
  readonly expect: ExpectedSnapshot;
  readonly sessionId?: string;
}
type Outcome<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly result: RpcFailureResult };
type StatResult = FileStamp | "missing" | "error";

const fail = (code: ChannelErrorCode, msg: string) => ({ ok: false as const, result: refusal(code, msg) });
const closedErr = () => fail("estela/closed", "the plugin is closed");
const sameStamp = (cur: StatResult, exp: FileStamp): boolean =>
  typeof cur === "object" && cur.size === exp.size && cur.mtimeMs === exp.mtimeMs;

function formatUnsupported(e: z.output<typeof unsupportedSchema>, redact: EstelaCore["redact"]): string {
  const raw = e.location?.path || / \(raw log: (.+)\)$/.exec(e.message)?.[1] || "session";
  const suf = ` (raw log: ${raw})`;
  const reason = (e.message.endsWith(suf) ? e.message.slice(0, -suf.length) : e.message).trim() || e.message.trim();
  return `dsh: ${redact(raw)}:1: unknown format generation: ${redact(reason || "unsupported session format")}`;
}

const statFile = (fs: Fs, path: string): Promise<StatResult> =>
  fs.stat(path, { followSymlinks: true }).then(
    (i) => (i ? { size: i.size, mtimeMs: i.mtimeMs } : "missing"),
    () => "error"
  );

async function checkAllStamps(fs: Fs, entry: IssuedSession): Promise<"ok" | "stale" | "error"> {
  const main = await statFile(fs, entry.target.path);
  if (main === "error" || !sameStamp(main, entry.expect.primary)) {
    return main === "error" ? "error" : "stale";
  }
  for (const extra of entry.expect.files ?? []) {
    const sub = await statFile(fs, extra.path);
    if (sub === "error") {
      return "error";
    }
    if (extra.state === "absent" ? sub !== "missing" : !sameStamp(sub, extra.stamp)) {
      return "stale";
    }
  }
  return "ok";
}

async function resolveChildLog(
  p: HostSessionPersistence,
  fs: Fs,
  mainPath: string,
  cid: string
): Promise<string | undefined> {
  if (!isSafeLaneId(cid)) {
    return undefined;
  }
  const snap = await p.stat(cid).catch(() => undefined);
  if (snap?.location?.path) {
    return snap.location.path;
  }
  const dir = join(dirname(dirname(mainPath)), cid);
  const files = (await fs.list(dir).catch(() => [])).filter((e) => e.kind === "file" && DSH_LOG_RE.test(e.name));
  const latest = files
    .map((e) => e.name)
    .toSorted()
    .at(-1);
  return latest ? join(dir, latest) : undefined;
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_ISSUED) {
    map.delete(map.keys().next().value!);
  }
}

export function createSessionRegistry(deps: {
  readonly persistence: HostSessionPersistence;
  readonly fs: Fs;
  readonly store: Pick<PluginStore, "cachedKeys" | "isCached">;
  readonly redact: EstelaCore["redact"];
}) {
  let closed = false;
  const issued = new Map<string, IssuedSession>();
  const pinned = new Map<string, { session: IssuedSession; count: number }>();
  const knownSubagents = new Map<string, readonly string[]>();
  const knownUnavailable = new Map<string, readonly string[]>();
  const isClosed = (): boolean => closed;

  async function compositeStamp(sessionId: string, mainPath: string, main: FileStamp) {
    const extras = new Set<string>(knownSubagents.get(sessionId) ?? []);
    const missing: string[] = [];
    for (const cid of knownUnavailable.get(sessionId) ?? []) {
      const p = await resolveChildLog(deps.persistence, deps.fs, mainPath, cid);
      if (p && p !== mainPath) {
        extras.add(p);
      } else {
        missing.push(cid);
      }
    }
    extras.delete(mainPath);
    const parts = [`${main.size}:${main.mtimeMs}`];
    const files: ExpectedFileStamp[] = [];
    for (const file of [...extras].toSorted()) {
      const sub = await statFile(deps.fs, file);
      if (typeof sub === "object") {
        parts.push(`${file}:${sub.size}:${sub.mtimeMs}`);
        files.push({ path: file, state: "present", stamp: sub });
      } else {
        parts.push(`${file}:${sub}`);
        if (sub === "missing") {
          files.push({ path: file, state: "absent" });
        }
      }
    }
    return { stamp: [...parts, ...missing.toSorted().map((id) => `missing:${id}`)].join("|"), files };
  }

  const updateKnown = (map: Map<string, readonly string[]>, id: string, items: string[]): void => {
    const unique = [...new Set(items)].toSorted();
    if (unique.length > 0) {
      setBounded(map, id, unique);
    } else {
      map.delete(id);
    }
  };

  const abortedOrClosed = (signal?: AbortSignal) =>
    isClosed() ? closedErr() : signal?.aborted ? fail("estela/failed", FIXED_FAILURE_MESSAGE) : undefined;

  async function statSessionPath(sessionId: string, signal?: AbortSignal): Promise<Outcome<{ readonly path: string }>> {
    let snap;
    try {
      snap = await deps.persistence.stat(sessionId, signal ? { signal } : undefined);
    } catch (error) {
      const u = z.safeParse(unsupportedSchema, error);
      return isClosed()
        ? closedErr()
        : fail("estela/failed", u.success ? formatUnsupported(u.data, deps.redact) : FIXED_FAILURE_MESSAGE);
    }
    if (isClosed()) {
      return closedErr();
    }
    const path = snap?.location?.path;
    if (!snap || !path) {
      return snap
        ? fail("estela/no-log", "this session has no log on disk yet")
        : fail("estela/unknown-session", "unknown session");
    }
    return { ok: true, path };
  }

  return {
    async open(sessionId: string, signal?: AbortSignal): Promise<Outcome<{ readonly traceId: string }>> {
      if (isClosed()) {
        return closedErr();
      }
      const target = await statSessionPath(sessionId, signal);
      if (!target.ok) {
        return target;
      }
      const info = await statFile(deps.fs, target.path);
      const afterStat = abortedOrClosed(signal);
      if (afterStat || typeof info !== "object") {
        return afterStat ?? fail("estela/failed", FIXED_FAILURE_MESSAGE);
      }
      const { stamp, files } = await compositeStamp(sessionId, target.path, info);
      const afterStamp = abortedOrClosed(signal);
      if (afterStamp) {
        return afterStamp;
      }
      const traceId = traceIdOf({ agent: "dsh", path: target.path, sessionId: stamp });
      const expect: ExpectedSnapshot = { primary: info, ...(files.length > 0 ? { files } : {}) };
      setBounded(issued, traceId, { key: traceId, target: { path: target.path }, expect, sessionId });
      return { ok: true, traceId };
    },

    async checkReady(traceId: string): Promise<Outcome<{ readonly session: IssuedSession }>> {
      const entry = issued.get(traceId);
      if (!entry) {
        return fail("estela/unknown-trace", "unknown trace");
      }
      if (deps.store.cachedKeys().includes(entry.key)) {
        return { ok: true, session: entry };
      }
      const status = await checkAllStamps(deps.fs, entry);
      if (status !== "stale") {
        return status === "error" ? fail("estela/failed", FIXED_FAILURE_MESSAGE) : { ok: true, session: entry };
      }
      if (deps.store.isCached && (await deps.store.isCached(entry.key))) {
        return isClosed() ? closedErr() : { ok: true, session: entry };
      }
      if (isClosed()) {
        return closedErr();
      }
      issued.delete(traceId);
      return fail("estela/stale", STALE_MESSAGE);
    },

    async checkUnavailableEvent(traceId: string, session: IssuedSession): Promise<RpcFailureResult | undefined> {
      if ((await checkAllStamps(deps.fs, session)) !== "stale") {
        return undefined;
      }
      issued.delete(traceId);
      return refusal("estela/stale", STALE_MESSAGE);
    },

    invalidate: (traceId: string): void => void issued.delete(traceId),

    rememberSourceFiles(session: IssuedSession, files?: readonly string[], unavailable?: readonly string[]): void {
      if (closed || !session.sessionId) {
        return;
      }
      if (files) {
        updateKnown(
          knownSubagents,
          session.sessionId,
          files.filter((f) => f !== session.target.path)
        );
      }
      if (unavailable) {
        updateKnown(knownUnavailable, session.sessionId, unavailable.filter(isSafeLaneId));
      }
    },

    resolve: (traceId: string): ResolvedSession | undefined => issued.get(traceId) ?? pinned.get(traceId)?.session,

    pin(traceId: string, session: IssuedSession): () => void {
      if (closed) {
        return () => {};
      }
      pinned.set(traceId, { session, count: (pinned.get(traceId)?.count ?? 0) + 1 });
      let released = false;
      return () => {
        if (!released) {
          released = true;
          const cur = pinned.get(traceId);
          if (cur && --cur.count <= 0) {
            pinned.delete(traceId);
          }
        }
      };
    },

    close(): void {
      closed = true;
      for (const m of [issued, pinned, knownSubagents, knownUnavailable]) {
        m.clear();
      }
    }
  };
}

export type SessionRegistry = ReturnType<typeof createSessionRegistry>;
