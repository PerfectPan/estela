import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createEstelaCore, type EstelaCore } from "@rivus/estela-server/core";
import { expect } from "vite-plus/test";
import * as z from "zod/mini";
import { reportExportPayloadSchema } from "../src/contract/channel.ts";
import { decodeEventDetail, decodeTraceView } from "../src/contract/view-codec.ts";
import { createChannelHost } from "../src/host/channel.ts";
import { createLocalPluginStore, mountHost } from "../src/host/mount.ts";
import type { EffectDisposer, HostContext, HostPeer, HostSessionPersistence, RpcHandler } from "../src/host/rpc.ts";
import { createSessionRegistry } from "../src/host/sessions.ts";
import { createWorkerPluginStore, type WorkerPluginStore } from "../src/host/worker/store-proxy.ts";

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
const repoDir = join(pluginDir, "../..");

export const hostEntryUrl = new URL("../src/host/index.ts", import.meta.url);
export const builtHostUrl = pathToFileURL(join(pluginDir, "dist/host.mjs"));
export const conformanceDir = join(repoDir, "fixtures/sessions/dsh/conformance");
export const plainFixture = join(conformanceDir, "plain/session.v4.jsonl");
export const zstdFixture = join(conformanceDir, "plain/session.v4.jsonl.zstd");
export const unknownGenFixture = join(repoDir, "fixtures/sessions/dsh/unknown-generation/session.v4.jsonl");
export const processHome = homedir();
export const baseFs = createEstelaCore({ redacts: false }).platform.fs;

const ownerPeer: HostPeer = { principal: { kind: "owner" } };
const openSchema = z.object({ traceId: z.string() });
const userPayload = z.looseObject({ text: z.string() });
const ALPHA = "!#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]^_`abcdefghijklmnopqrstuvwxyz{|}~";
type CallFn = (ep: string, p: unknown) => ReturnType<RpcHandler>;
type Fs = EstelaCore["platform"]["fs"];

export function unwrapOk(res: Awaited<ReturnType<RpcHandler>>): unknown {
  expect(res.ok).toBe(true);
  if (!res.ok) {
    throw new Error(`expected ok RPC result, got ${res.error.code}: ${res.error.message}`);
  }
  return res.value;
}

export function expectErr(res: Awaited<ReturnType<RpcHandler>>, code: string, message?: string) {
  expect(res.ok).toBe(false);
  if (res.ok) {
    throw new Error(`expected ${code}`);
  }
  expect([res.error.code, res.error.details]).toEqual([code, {}]);
  if (message !== undefined) {
    expect(res.error.message).toBe(message);
  }
  return res.error;
}

export const openId = async (call: CallFn, sessionId = "s") =>
  z.parse(openSchema, unwrapOk(await call("session/open", { sessionId }))).traceId;
export const viewOf = async (call: CallFn, traceId: string) =>
  decodeTraceView(unwrapOk(await call("trace/view", { traceId })));
export const reportOf = async (call: CallFn, traceId: string, locale: string) =>
  z.parse(reportExportPayloadSchema, unwrapOk(await call("trace/report", { traceId, locale })));
export const eventOf = async (call: CallFn, traceId: string, id: string) =>
  decodeEventDetail(unwrapOk(await call("trace/event", { traceId, id })));
export const firstUserText = async (v: unknown) =>
  z.parse(userPayload, (await decodeTraceView(v)).trace.events.find((e) => e.kind === "user")!.payload).text;
export const highEntropyAscii = (n: number) => Array.from(randomBytes(n), (b) => ALPHA[b % ALPHA.length]).join("");
export const samePath = (a: string, b: string) => a.replaceAll("\\", "/") === b.replaceAll("\\", "/");

export const statFiles = (files: string[] | Record<string, string>, kind = "jsonl"): HostSessionPersistence => {
  const map = Array.isArray(files) ? Object.fromEntries(files.map((p, i) => [String(i), p])) : files;
  return { stat: async (id) => (map[id] ? { location: { kind, path: map[id] } } : undefined) };
};
export const writeFiles = (entries: Record<string, string>) =>
  Promise.all(
    Object.entries(entries).map(async ([p, b]) => (await fs.mkdir(dirname(p), { recursive: true }), fs.writeFile(p, b)))
  );

export function createTempDirs() {
  const dirs: string[] = [];
  return {
    async make(prefix: string, sub?: string): Promise<string> {
      const root = await fs.mkdtemp(join(tmpdir(), prefix));
      dirs.push(root);
      if (!sub) {
        return root;
      }
      const nested = join(root, sub);
      await fs.mkdir(nested, { recursive: true });
      return nested;
    },
    cleanup: () => Promise.all(dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })))
  };
}

export const dshUserLine = (seq: number, text: string, id = `u-${seq}`, time = 1767225600000 + seq * 1000) =>
  JSON.stringify({
    type: "user/message",
    seq,
    time,
    data: { role: "user", content: [{ type: "text", text }], source: { kind: "user" }, id }
  });

export const dshSession = (id: string, msgs: readonly string[], cwd: string) =>
  `${[JSON.stringify({ type: "session", version: 4, id, createdAt: 1767225600000, cwd }), ...msgs.map((m, i) => dshUserLine(i + 1, m, `u-${id}-${i}`))].join("\n")}\n`;

export function expectNoHomeLeak(text: string, home: string): void {
  const shown = text.toLowerCase();
  const forms = (p: string) =>
    [p, win32.normalize(p), p.replaceAll("\\", "/")].flatMap((s) => [s, JSON.stringify(s).slice(1, -1)]);
  for (const needle of [home, processHome].flatMap(forms)) {
    expect(shown).not.toContain(needle.toLowerCase());
  }
}

export async function bumpMtime(file: string, stepMs = 5000): Promise<void> {
  const next = new Date(Math.ceil(Math.max(Date.now(), (await fs.stat(file)).mtimeMs) / 1000) * 1000 + stepMs);
  await fs.utimes(file, next, next);
}

export const makePlatform = (home: string, env: Record<string, string> = {}, customFs?: Fs) => ({
  ...createEstelaCore({ redacts: false }).platform,
  home,
  env,
  ...(customFs ? { fs: customFs } : {})
});

export const interceptRead = (orig: Fs, match: string, before: (path: string) => Promise<void>): Fs => ({
  ...orig,
  read: (p, r) =>
    samePath(p, match)
      ? (async function* () {
          await before(p);
          yield* orig.read(p, r);
        })()
      : orig.read(p, r)
});

export function createFakeHostContext(persistence: HostSessionPersistence, onUnregister?: () => void | Promise<void>) {
  let registeredChannel: string | undefined;
  let handler: RpcHandler | undefined;
  let unregistered = false;
  const disposers: EffectDisposer[] = [];
  const handle = (ch: string, fn: RpcHandler) => (
    ([registeredChannel, handler] = [ch, fn]),
    async () => ((unregistered = true), await onUnregister?.())
  );
  const ctx: HostContext = {
    connection: new (class {
      get rpc() {
        return { handle };
      }
    })(),
    sessionPersistence: persistence,
    effect: (cb) => {
      const cleanup = cb();
      if (cleanup) {
        disposers.push(cleanup);
      }
    }
  };
  return {
    ctx,
    registeredChannel: () => registeredChannel,
    unregistered: () => unregistered,
    call: (ep: string, p: unknown, o: { signal?: AbortSignal; peer?: HostPeer | undefined } = {}) =>
      handler!(ep, p, o.signal ?? new AbortController().signal, "peer" in o ? o.peer : ownerPeer),
    async dispose() {
      for (const cleanup of disposers.splice(0)) {
        await cleanup();
      }
    }
  };
}

export async function withMounted<T>(
  persistence: HostSessionPersistence,
  opts: Parameters<typeof mountHost>[1],
  fn: (h: ReturnType<typeof createFakeHostContext>) => Promise<T>,
  onUnregister?: () => void | Promise<void>
): Promise<T> {
  const h = createFakeHostContext(persistence, onUnregister);
  mountHost(h.ctx, opts);
  try {
    return await fn(h);
  } finally {
    await h.dispose();
  }
}

export function setupLocalChannel(o: {
  home: string;
  persistence: HostSessionPersistence;
  fs?: Fs;
  readReportShell?: () => Promise<string>;
}) {
  let registry!: ReturnType<typeof createSessionRegistry>;
  const core = createEstelaCore({
    platform: makePlatform(o.home, {}, o.fs),
    redacts: true,
    resolve: (id) => registry.resolve(id)
  });
  const store = createLocalPluginStore(core);
  registry = createSessionRegistry({ persistence: o.persistence, fs: core.platform.fs, store, redact: core.redact });
  const channel = createChannelHost({
    store,
    redact: core.redact,
    sessions: registry,
    ...(o.readReportShell ? { readReportShell: o.readReportShell } : {})
  });
  const call = (ep: string, p: unknown, sig = new AbortController().signal, o2?: { peer?: HostPeer | undefined }) =>
    channel.handler(ep, p, sig, o2 && "peer" in o2 ? o2.peer : ownerPeer);
  return { core, registry, channel, call };
}

export async function setupWorkerChannel(entryUrl: URL, file: string, root: string, stores: WorkerPluginStore[]) {
  const core = createEstelaCore({ redacts: true });
  let registry!: ReturnType<typeof createSessionRegistry>;
  const workerStore = createWorkerPluginStore({
    entryUrl,
    redacts: true,
    home: root,
    resolve: (id) => registry.resolve(id)
  });
  stores.push(workerStore);
  registry = createSessionRegistry({
    persistence: statFiles({ s: file }),
    fs: core.platform.fs,
    store: workerStore,
    redact: core.redact
  });
  const channel = createChannelHost({ store: workerStore, redact: core.redact, sessions: registry });
  const call = (ep: string, p: unknown) => channel.handler(ep, p, new AbortController().signal, ownerPeer);
  return { workerStore, call, traceId: await openId(call) };
}
