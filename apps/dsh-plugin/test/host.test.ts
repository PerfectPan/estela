import * as fs from "node:fs/promises";
import { dirname, join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { REPORT_DATA_PLACEHOLDER, REPORT_ELEMENT_ID } from "@rivus/estela-core";
import { createEstelaCore, type EstelaCore } from "@rivus/estela-server/core";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as z from "zod/mini";
import { CHANNEL } from "../src/contract/channel.ts";
import { decodeEventDetail, decodeTraceView } from "../src/contract/view-codec.ts";
import { apply, inject, name } from "../src/host/index.ts";
import {
  resolveConnectionRpc,
  type HostConnection,
  type HostConnectionRpc,
  type HostPeer,
  type HostSessionPersistence,
  type RpcHandler
} from "../src/host/rpc.ts";
import { createSessionRegistry, FIXED_FAILURE_MESSAGE } from "../src/host/sessions.ts";
import * as H from "./host-harness.ts";

const FAKE_USER = "fake-dsh-user-alice";
const SECRET = "sk-abcdefghijklmnop";
const TEST_SHELL = `<!DOCTYPE html><html><body>${REPORT_DATA_PLACEHOLDER}</body></html>`;
const temps = H.createTempDirs();
const err = H.expectErr;

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await temps.cleanup();
});

const reportJson = (html: string): unknown => {
  const pre = `<script type="application/json" id="${REPORT_ELEMENT_ID}">`;
  const start = html.indexOf(pre) + pre.length;
  return JSON.parse(html.slice(start, html.indexOf("</script>", start)));
};
const fail = (
  res: { ok: true } | { ok: false; result: Awaited<ReturnType<RpcHandler>> },
  code: string,
  msg?: string
) => {
  expect(res.ok).toBe(false);
  if (!res.ok) {
    err(res.result, code, msg);
  }
};

describe("dsh host plugin, /estela channel, rpc, and session registry", () => {
  it("resolves prototype rpc getter past proxy traps, falls back to plain rpc, and rejects malformed objects", () => {
    const handle = vi.fn<HostConnectionRpc["handle"]>();
    const seenThis: unknown[] = [];
    class FakeConn implements HostConnection {
      get rpc(): HostConnectionRpc {
        seenThis.push(this);
        return { handle };
      }
    }
    const proxy = new Proxy(new FakeConn(), {
      get(obj, prop, receiver) {
        if (prop === "rpc") {
          throw new Error('cannot get property "webServer" without inject');
        }
        return Reflect.get(obj, prop, receiver);
      }
    });
    const noop = async () => ({ ok: true as const, value: { traceId: "t1" } });
    resolveConnectionRpc(proxy).handle(CHANNEL, noop);
    expect(seenThis).toEqual([proxy]);
    expect(handle).toHaveBeenCalledWith(CHANNEL, noop);

    const channels: string[] = [];
    const plain: HostConnection = {
      rpc: {
        channels,
        handle(this: { channels: string[] }, ch: string) {
          this.channels.push(ch);
        }
      } as HostConnectionRpc
    };
    resolveConnectionRpc(plain).handle(CHANNEL, noop);
    expect(channels).toEqual([CHANNEL]);
    expect(() => resolveConnectionRpc({ rpc: {} } as unknown as HostConnection)).toThrow(/invalid/i);
  });

  it("exports metadata, starts lazily, and serves open/view/event for plain and zstd logs", async () => {
    expect([name, inject]).toEqual(["@rivus/dsh-estela", ["connection", "webServer", "sessionPersistence"]]);
    const home = await temps.make("dsh-host-", FAKE_USER);
    const statSpy = vi.fn<HostSessionPersistence["stat"]>(
      H.statFiles({ plain: H.plainFixture, zstd: H.zstdFixture }).stat
    );
    const readSpy = vi.fn<EstelaCore["platform"]["fs"]["read"]>(H.baseFs.read);
    let ctxRef!: ReturnType<typeof H.createFakeHostContext>;
    const platform = H.makePlatform(home, {}, { ...H.baseFs, read: readSpy });
    await H.withMounted({ stat: statSpy }, { platform }, async (h) => {
      ctxRef = h;
      expect([h.registeredChannel(), statSpy.mock.calls.length, readSpy.mock.calls.length]).toEqual([CHANNEL, 0, 0]);
      for (const sid of ["plain", "zstd"]) {
        const traceId = await H.openId(h.call, sid);
        const view = await H.viewOf(h.call, traceId);
        const firstId = view.trace.events[0]!.id;
        const ev = await H.eventOf(h.call, traceId, firstId);
        expect([view.traceId, ev.id, ev.originalStatus]).toEqual([traceId, firstId, "available"]);
      }
    });
    expect(ctxRef.unregistered()).toBe(true);
  });

  it("refuses non-owner peers, bad requests, and unknown traceIds before touching persistence, fs, or store (DSH-14)", async () => {
    const home = await temps.make("dsh-guards-", FAKE_USER);
    const file = join(home, "s.v4.jsonl");
    await H.writeFiles({ [file]: H.dshSession("s", ["hi"], home) });
    const pStat = vi.fn<HostSessionPersistence["stat"]>(H.statFiles({ s: file }).stat);
    const fsStat = vi.fn<EstelaCore["platform"]["fs"]["stat"]>(H.baseFs.stat);
    const fsRead = vi.fn<EstelaCore["platform"]["fs"]["read"]>(H.baseFs.read);
    const { core, call } = H.setupLocalChannel({
      home,
      persistence: { stat: pStat },
      fs: { ...H.baseFs, stat: fsStat, read: fsRead }
    });
    const spies = [
      pStat,
      fsStat,
      fsRead,
      vi.spyOn(core.store, "open"),
      vi.spyOn(core.store, "view"),
      vi.spyOn(core.store, "event")
    ];
    const sig = new AbortController().signal;

    for (const peer of [{ principal: { kind: "guest" } }, { principal: {} }, undefined]) {
      err(
        await call("session/open", { sessionId: "s" }, sig, { peer }),
        "estela/forbidden",
        "only the owner may read sessions"
      );
    }
    const bad: [string, unknown][] = [
      ["unknown/endpoint", {}],
      ["session/open", {}],
      ["session/open", { sessionId: "" }],
      ["session/open", { sessionId: "a".repeat(257) }],
      ["session/open", { sessionId: "bad\u0000id" }],
      ["trace/view", { traceId: "line\nbreak" }],
      ["trace/event", { traceId: "ok", id: "" }],
      ["trace/report", { traceId: "ok", locale: "fr" }]
    ];
    for (const [ep, p] of bad) {
      err(await call(ep, p, sig), "estela/bad-request");
    }
    for (const [ep, p] of [
      ["trace/view", { traceId: "x" }],
      ["trace/event", { traceId: "x", id: "e1" }],
      ["trace/report", { traceId: "x" }]
    ] as const) {
      err(await call(ep, p, sig), "estela/unknown-trace");
    }
    expect(spies.every((s) => s.mock.calls.length === 0)).toBe(true);
  });

  it("contains exceptions and reports no-log, unknown-generation, unreadable, and vanishing failures without leaking homes", async () => {
    const home = await temps.make("dsh-errors-", FAKE_USER);
    const [unknownCopy, vanishing, unreadable] = [
      join(home, "u/s.v4.jsonl"),
      join(home, "v.v4.jsonl"),
      join(home, "r/s.v4.jsonl")
    ];
    await fs.mkdir(dirname(unknownCopy), { recursive: true });
    await Promise.all([
      fs.cp(H.unknownGenFixture, unknownCopy),
      H.writeFiles({ [vanishing]: H.dshSession("van", ["hi"], home), [unreadable]: H.dshSession("unr", ["hi"], home) })
    ]);
    const fmtPath = join(home, "future/session.v9.jsonl");
    const dshRefusal = Object.assign(new Error(`unsupported v9 with ${SECRET} (raw log: ${fmtPath})`), {
      name: "SessionFormatUnsupportedError",
      location: { kind: "jsonl", path: fmtPath }
    });
    const customFs = H.interceptRead(H.baseFs, unreadable, async (p) => {
      throw new Error(`EACCES: open '${p}'`);
    });
    const paths: Record<string, string> = { "unknown-gen": unknownCopy, vanishing, unreadable };
    const stat: HostSessionPersistence["stat"] = async (id) => {
      if (id === "no-log") {
        return {};
      }
      if (id === "dsh-format") {
        throw dshRefusal;
      }
      if (id === "crash") {
        throw new Error(`secret crash in ${home}`);
      }
      return paths[id] ? { location: { kind: "jsonl", path: paths[id] } } : undefined;
    };
    const throwingPeer: HostPeer = {
      get principal(): never {
        throw new Error(`unexpected ${home}/${FAKE_USER}`);
      }
    };
    await H.withMounted({ stat }, { platform: H.makePlatform(home, {}, customFs) }, async (h) => {
      err(
        await h.call("session/open", { sessionId: "s" }, { peer: throwingPeer }),
        "estela/failed",
        FIXED_FAILURE_MESSAGE
      );
      err(await h.call("session/open", { sessionId: "crash" }), "estela/failed", FIXED_FAILURE_MESSAGE);
      err(await h.call("session/open", { sessionId: "missing" }), "estela/unknown-session");
      err(await h.call("session/open", { sessionId: "no-log" }), "estela/no-log");
      const fmt = err(await h.call("session/open", { sessionId: "dsh-format" }), "estela/failed");
      expect(fmt.message.includes("unknown format generation") && !fmt.message.includes(SECRET)).toBe(true);
      H.expectNoHomeLeak(fmt.message, home);
      for (const id of ["unknown-gen", "unreadable"]) {
        H.expectNoHomeLeak(
          err(await h.call("trace/view", { traceId: await H.openId(h.call, id) }), "estela/failed").message,
          home
        );
      }
      const vanId = await H.openId(h.call, "vanishing");
      await fs.rm(vanishing);
      err(await h.call("trace/view", { traceId: vanId }), "estela/stale");
    });
  });

  it("redacts live views by default, honors ESTELA_REDACT=0, and always redacts trace/report with zero disk writes", async () => {
    const home = await temps.make("dsh-redact-", FAKE_USER);
    const file = join(home, "session.v4.jsonl");
    const line = `Read ${home}/secret.txt and ${H.processHome}/.ssh/id_rsa using ${SECRET} and price $& $$`;
    await H.writeFiles({ [file]: H.dshSession("sess-redact", [line], join(home, "work")) });
    const filesBefore = (await fs.readdir(home)).toSorted();
    const persistence = H.statFiles({ s: file });

    await H.withMounted(persistence, { platform: H.makePlatform(home, {}) }, async (h) => {
      const rView = JSON.stringify(H.unwrapOk(await h.call("trace/view", { traceId: await H.openId(h.call) })));
      H.expectNoHomeLeak(rView, home);
      expect(rView).not.toContain(SECRET);
    });

    const readShell = vi.fn<() => Promise<string>>(async () => TEST_SHELL);
    const opts = { platform: H.makePlatform(home, { ESTELA_REDACT: "0" }), readReportShell: readShell };
    await H.withMounted(persistence, opts, async (h) => {
      const traceId = await H.openId(h.call);
      expect(JSON.stringify(H.unwrapOk(await h.call("trace/view", { traceId })))).toContain(SECRET);
      expect(readShell).not.toHaveBeenCalled();
      const payload = await H.reportOf(h.call, traceId, "zh-CN");
      expect(payload).toMatchObject({
        filename: "estela-report-sess-redact.html",
        truncated: false,
        events: payload.total
      });
      H.expectNoHomeLeak(payload.html, home);
      expect(payload.html.includes(REPORT_DATA_PLACEHOLDER) || payload.html.includes(SECRET)).toBe(false);
      expect(payload.html.includes("~/secret.txt") && payload.html.includes("price $& $$")).toBe(true);
      const emb = z.parse(
        z.object({ locale: z.optional(z.string()), events: z.array(z.object({ originalStatus: z.string() })) }),
        reportJson(payload.html)
      );
      expect([emb.locale, emb.events[0]?.originalStatus]).toEqual(["zh-CN", "available"]);
      H.unwrapOk(await h.call("trace/report", { traceId }));
      expect([readShell.mock.calls.length, (await fs.readdir(home)).toSorted()]).toEqual([1, filesBefore]);
    });

    vi.stubEnv("ESTELA_REDACT", "0");
    const worker = H.createFakeHostContext(persistence);
    apply(worker.ctx);
    expect(JSON.stringify(await H.viewOf(worker.call, await H.openId(worker.call)))).toContain(SECRET);
    await worker.dispose();
  });

  it("aliases unsafe subagent ids, resolves them back, and refuses unknown aliases", async () => {
    const home = await temps.make("dsh-ids-");
    const [parent, child] = [
      join(home, "project/dsh-parent/session.v4.jsonl"),
      join(home, "project/spawn child/session.v4.jsonl")
    ];
    const prompt = JSON.stringify(`delegate work from ${join(H.processHome, "notes.md")}`).slice(1, -1);
    const [pRaw, cRaw] = await Promise.all([
      fs.readFile(join(H.conformanceDir, "parent/session.v4.jsonl"), "utf8"),
      fs.readFile(join(H.conformanceDir, "spawn-child/session.v4.jsonl"), "utf8")
    ]);
    await H.writeFiles({
      [parent]: pRaw
        .replace('"childId":"spawn-child"', '"childId":"spawn child"')
        .replace('"text":"delegate work"', `"text":"${prompt}"`),
      [child]: cRaw.replace('"id":"spawn-child"', '"id":"spawn child"')
    });
    const { call, channel } = H.setupLocalChannel({ home, persistence: H.statFiles({ s: parent }) });
    const traceId = await H.openId(call);
    const viewVal = H.unwrapOk(await call("trace/view", { traceId }));
    const ser = JSON.stringify(viewVal);
    expect(['"id":"@l1"', '"id":"@e3"', '"id":"session.v4.jsonl:2"'].every((s) => ser.includes(s))).toBe(true);
    H.expectNoHomeLeak(ser, home);
    const view = await decodeTraceView(viewVal);
    const aliasIds = view.trace.events.filter((ev) => ev.agentId === "@l1").map((ev) => ev.id);
    expect(aliasIds.every((id) => /^@e\d+$/.test(id))).toBe(true);
    for (const id of aliasIds) {
      const evVal = H.unwrapOk(await call("trace/event", { traceId, id }));
      const detail = await decodeEventDetail(evVal);
      expect([detail.id, detail.originalStatus]).toEqual([id, "available"]);
      H.expectNoHomeLeak(JSON.stringify(evVal), home);
    }
    const beyond = `@e${view.trace.events.length}`;
    err(await call("trace/event", { traceId, id: beyond }), "estela/failed", `no event ${beyond} in ${traceId}`);
    channel.dispose();
  });

  it("aborts sole caller without caching, preserves concurrent survivor, hides shell errors, and closes on dispose", async () => {
    const home = await temps.make("dsh-lifecycle-", FAKE_USER);
    const file = join(home, "session.v4.jsonl");
    await H.writeFiles({ [file]: H.dshSession("slow", ["hello"], home) });
    let [gate, started] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const reset = () => void ([gate, started] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]);
    const gatedFs = H.interceptRead(H.baseFs, file, async () => (started.resolve(), await gate.promise));
    const { core, registry, channel, call } = H.setupLocalChannel({
      home,
      persistence: H.statFiles({ slow: file }),
      fs: gatedFs,
      readReportShell: async () => {
        throw new Error(`ENOENT ${home}/report-shell.html`);
      }
    });

    const id1 = await H.openId(call, "slow");
    const ac1 = new AbortController();
    const sole = call("trace/view", { traceId: id1 }, ac1.signal);
    await started.promise;
    ac1.abort();
    gate.resolve();
    expect([(await sole).ok, core.store.cachedKeys()]).toEqual([false, []]);

    reset();
    const acA = new AbortController();
    const [callA, callB] = [call("trace/view", { traceId: id1 }, acA.signal), call("trace/view", { traceId: id1 })];
    await started.promise;
    acA.abort();
    gate.resolve();
    expect([(await callA).ok, (await callB).ok]).toEqual([false, true]);
    err(await call("trace/report", { traceId: id1 }), "estela/failed", "the report template could not be loaded");

    await H.writeFiles({ [file]: H.dshSession("slow", ["hello 2"], home) });
    await H.bumpMtime(file, 5000);
    const id2 = await H.openId(call, "slow");
    reset();
    const inFlight = call("trace/view", { traceId: id2 });
    await started.promise;
    channel.dispose();
    gate.resolve();
    err(await inFlight, "estela/closed", "the plugin is closed");
    expect(registry.resolve(id2)).toBeUndefined();
    for (const [ep, p] of [
      ["session/open", { sessionId: "slow" }],
      ["trace/view", { traceId: id2 }],
      ["trace/event", { traceId: id2, id: "e1" }],
      ["trace/report", { traceId: id2 }]
    ] as const) {
      err(await call(ep, p), "estela/closed");
    }
  });

  it("rotates trace ids, caps retention at 16 with pinning, handles stat errors, stale races, zstd append, and relocation (DSH-9)", async () => {
    const home = await temps.make("dsh-sessions-");
    const files = Array.from({ length: 18 }, (_, i) => join(home, `s-${i}.v4.jsonl`));
    await H.writeFiles(Object.fromEntries(files.map((f, i) => [f, H.dshSession(`s-${i}`, [`msg ${i}`], home)])));
    let failStatOnce = false;
    const statFs: EstelaCore["platform"]["fs"] = {
      ...H.baseFs,
      async stat(p, o) {
        if (failStatOnce && H.samePath(p, files[17]!)) {
          failStatOnce = false;
          throw new Error("EIO");
        }
        return H.baseFs.stat(p, o);
      }
    };
    const core = createEstelaCore({ redacts: true });
    const registry = createSessionRegistry({
      persistence: H.statFiles(files, "other"),
      fs: statFs,
      store: core.store,
      redact: core.redact
    });

    const a1 = await registry.open("0");
    await H.bumpMtime(files[0]!, 5000);
    const a2 = await registry.open("0");
    expect(a1.ok && a2.ok && a2.traceId !== a1.traceId).toBe(true);
    if (!a1.ok || !a2.ok) {
      return;
    }
    const readyA2 = await registry.checkReady(a2.traceId);
    expect(readyA2.ok).toBe(true);
    const unpin = readyA2.ok ? registry.pin(a2.traceId, readyA2.session) : () => {};
    const issuedIds: string[] = [];
    for (let i = 1; i < 18; i += 1) {
      const opened = await registry.open(String(i));
      expect(opened.ok).toBe(true);
      if (opened.ok) {
        issuedIds.push(opened.traceId);
      }
    }
    expect(registry.resolve(a2.traceId)).toBeDefined();
    fail(await registry.checkReady(a1.traceId), "estela/unknown-trace");
    unpin();
    expect(registry.resolve(a2.traceId)).toBeUndefined();

    const latestId = issuedIds.at(-1)!;
    failStatOnce = true;
    fail(await registry.checkReady(latestId), "estela/failed", FIXED_FAILURE_MESSAGE);
    expect((await registry.checkReady(latestId)).ok).toBe(true);

    const pending = Promise.withResolvers<void>();
    const closing = createSessionRegistry({
      persistence: { stat: async () => (await pending.promise, { location: { kind: "jsonl", path: files[0]! } }) },
      fs: H.baseFs,
      store: core.store,
      redact: core.redact
    });
    const openPending = closing.open("0");
    closing.close();
    pending.resolve();
    fail(await openPending, "estela/closed");

    const raceFiles = files.slice(0, 4);
    let [rewrite, readCount] = [false, 0];
    const racingFs = H.interceptRead(H.baseFs, raceFiles[0]!, async () => {
      readCount += 1;
      if (rewrite) {
        rewrite = false;
        await H.writeFiles({ [raceFiles[0]!]: H.dshSession("s-0", ["replacement"], home) });
        await H.bumpMtime(raceFiles[0]!, 5000);
      }
    });
    const race = H.setupLocalChannel({ home, persistence: H.statFiles(raceFiles), fs: racingFs });
    let [id0, eventId0] = ["", ""];
    for (let i = 0; i < 4; i += 1) {
      const tid = await H.openId(race.call, String(i));
      const view = await H.viewOf(race.call, tid);
      if (i === 0) {
        [id0, eventId0] = [tid, view.trace.events[0]!.id];
      }
    }
    expect(race.core.store.cachedKeys()).not.toContain(id0);
    rewrite = true;
    const [r1, r2] = await Promise.all([
      race.call("trace/event", { traceId: id0, id: eventId0 }),
      race.call("trace/event", { traceId: id0, id: eventId0 })
    ]);
    err(r1, "estela/stale");
    err(r2, "estela/stale");
    expect([race.registry.resolve(id0), race.core.store.cachedKeys().includes(id0)]).toEqual([undefined, false]);

    const [id0b, readsBefore] = [await H.openId(race.call, "0"), readCount];
    await H.writeFiles({ [raceFiles[0]!]: H.dshSession("s-0", ["mutated before open"], home) });
    await H.bumpMtime(raceFiles[0]!, 10_000);
    err(await race.call("trace/view", { traceId: id0b }), "estela/stale");
    expect(readCount).toBe(readsBefore);

    const cwFile = join(home, "cw.v4.jsonl");
    await H.writeFiles({ [cwFile]: H.dshSession("cw", ["first", "second"], home) });
    const cw = H.setupLocalChannel({ home, persistence: H.statFiles({ cw: cwFile }) });
    const cwId = await H.openId(cw.call, "cw");
    const secondId = (await H.viewOf(cw.call, cwId)).trace.events[1]!.id;
    await H.writeFiles({ [cwFile]: H.dshSession("cw", ["first", "second", "third"], home) });
    await H.bumpMtime(cwFile, 3000);
    expect((await H.eventOf(cw.call, cwId, secondId)).originalStatus).toBe("available");
    await H.writeFiles({ [cwFile]: H.dshSession("cw", ["first"], home) });
    await H.bumpMtime(cwFile, 6000);
    err(await cw.call("trace/event", { traceId: cwId, id: secondId }), "estela/stale");
    expect(cw.registry.resolve(cwId)).toBeUndefined();

    const nextId = await H.openId(cw.call, "cw");
    const firstId = (await H.viewOf(cw.call, nextId)).trace.events[0]!.id;
    const { originalStatus: _ignored, ...rest } = await cw.core.store.event(nextId, firstId);
    const fakeUnavail = { ...rest, originalStatus: "unavailable", reason: "corrupt record" } as Awaited<
      ReturnType<typeof cw.core.store.event>
    >;
    vi.spyOn(cw.core.store, "event").mockResolvedValueOnce(fakeUnavail);
    expect(await H.eventOf(cw.call, nextId, firstId)).toMatchObject({
      originalStatus: "unavailable",
      reason: "corrupt record"
    });
    expect(cw.registry.resolve(nextId)).toBeDefined();

    const [oldZ, newZ] = [join(home, "z-old/session.v4.jsonl.zstd"), join(home, "z-new/session.v4.jsonl.zstd")];
    await Promise.all([fs.mkdir(dirname(oldZ), { recursive: true }), fs.mkdir(dirname(newZ), { recursive: true })]);
    await fs.cp(H.zstdFixture, oldZ);
    let curPath = oldZ;
    const zCh = H.setupLocalChannel({
      home,
      persistence: { stat: async () => ({ location: { kind: "jsonl", path: curPath } }) }
    });
    const zId = await H.openId(zCh.call, "z");
    const zFirstId = (await H.viewOf(zCh.call, zId)).trace.events[0]!.id;
    await fs.appendFile(
      oldZ,
      zstdCompressSync(Buffer.from(`${H.dshUserLine(99, "appended zstd", "u-99", 1767225999000)}\n`))
    );
    await H.bumpMtime(oldZ, 5000);
    H.unwrapOk(await zCh.call("trace/event", { traceId: zId, id: zFirstId }));
    await fs.rename(oldZ, newZ);
    curPath = newZ;
    err(await zCh.call("trace/event", { traceId: zId, id: zFirstId }), "estela/stale");
  });
});
