import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { tempBag } from "../../test/support/helpers.ts";
import type { IndexEvent } from "./index.ts";
import { isBroken, isBusy, isTransient, sqliteErrcode } from "./session-index-schema.ts";
import type { IndexSummary, OpenIndexOptions, SessionIndex } from "./session-index-types.ts";
import { openSessionIndex, sessionIndexFile } from "./session-index.ts";

const bag = tempBag("session-index-");
const posix = process.platform !== "win32";
afterEach(() => bag.clean());

const expectMode = (p: string, mode: number) => {
  if (posix) {
    expect(statSync(p).mode & 0o777, p).toBe(mode);
  }
};
const openIndex = (opts: OpenIndexOptions): SessionIndex => {
  const h = openSessionIndex(opts);
  if (h.status !== "open") {
    throw new Error(`expected open, got ${h.status}`);
  }
  return bag.own(h);
};
const sum = (traceId: string, p: Partial<IndexSummary> = {}): IndexSummary => ({
  traceId,
  path: `/logs/${traceId}.jsonl`,
  agent: "claude-code",
  size: 10,
  mtimeMs: 1_000,
  title: "Fix the auth refresh",
  summary: { turns: 2, requests: 4, inputTokens: 118_400, outputTokens: 0 },
  prompts: ["Run the tests please"],
  ...p
});
const ev = (text: string, position = 1): IndexEvent => ({
  position,
  text,
  kind: "assistant",
  ts: 42,
  offset: 12,
  length: 17
});
const sqlErr = (errcode: number) => Object.assign(new Error("sqlite"), { errcode });

describe("session index", () => {
  it("resolves path, classifies SQLite error codes, and handles disabled/unavailable dirs", async () => {
    expect(sessionIndexFile({ XDG_CACHE_HOME: "/xdg" }, "/h/u")).toBe(join("/xdg", "rivus-estela", "index.sqlite"));
    expect(sessionIndexFile({ XDG_CACHE_HOME: "" }, "/h/u")).toBe(
      join("/h/u", ".cache", "rivus-estela", "index.sqlite")
    );
    expect(sqliteErrcode(sqlErr(261))).toBe(261);
    expect(sqliteErrcode(new Error("x"))).toBeUndefined();
    expect([5, 6, 261, 517, 773, 262].every((c) => isBusy(sqlErr(c)))).toBe(true);
    expect([11, 26, 267, 8, 14].some((c) => isBusy(sqlErr(c))) || isBusy(new Error("locked"))).toBe(false);
    expect([10, 5898, 261].every((c) => isTransient(sqlErr(c)))).toBe(true);
    expect([11, 26, 8, 13, 14].some((c) => isTransient(sqlErr(c))) || isTransient(new Error("io"))).toBe(false);
    expect([11, 26, 267, 523, 779].every((c) => isBroken(sqlErr(c)))).toBe(true);
    expect([5, 6, 261, 8, 14].some((c) => isBroken(sqlErr(c))) || isBroken(new Error("bad"))).toBe(false);

    const dir = await bag.dir();
    const missing = join(dir, "missing", "index.sqlite");
    expect(openSessionIndex({ summaryVersion: 1, file: missing, enabled: false })).toEqual({
      status: "disabled",
      file: missing
    });
    expect(() => statSync(missing)).toThrow(/ENOENT/);

    const blocker = join(dir, "blocker");
    writeFileSync(blocker, "");
    const blocked = openSessionIndex({ summaryVersion: 1, env: { XDG_CACHE_HOME: blocker }, homeDir: "/h/u" });
    expect(blocked.status === "unavailable" && blocked.reason).toMatch(/ENOTDIR|EEXIST|ENOENT|not a directory/i);

    if (posix) {
      const ro = join(dir, "ro");
      mkdirSync(ro);
      chmodSync(ro, 0o500);
      try {
        const denied = openSessionIndex({ summaryVersion: 1, env: { XDG_CACHE_HOME: ro }, homeDir: "/h/u" });
        expect(denied.status === "unavailable" && denied.reason).toMatch(/EACCES|permission/i);
      } finally {
        chmodSync(ro, 0o700);
      }
    }
  });

  it("persists summaries/costs/mtimes, enforces WAL & 0700/0600, isolates shared DB rows, and rebuilds on corruption", async () => {
    const base = join(await bag.dir(), "rivus-estela");
    mkdirSync(base, { mode: 0o755 });
    chmodSync(base, 0o755);
    const file = join(base, "index.sqlite");
    const idx = openIndex({ summaryVersion: 1, file });
    idx.putHeads([{ traceId: "head", agent: "grok", path: "/logs/h.jsonl", size: 1, mtimeMs: 2 }]);
    const priced = {
      turns: 0,
      requests: 3,
      failedTools: 0,
      cost: { status: "priced" as const, prices: "p1", usd: 0.25, unpriced: 1 }
    };
    const oc = (id: string, title: string, r: number, p: string) =>
      sum(`db-${id}`, {
        sessionId: id,
        agent: "opencode",
        path: "/logs/oc.db",
        title,
        summary: { requests: r },
        prompts: [p]
      });
    idx.putSummaries([
      sum("a", { mtimeMs: 1_758_000_000_123.456, summary: priced }),
      sum("b", { summary: { requests: 2, cost: { status: "none", prices: "p1", unpriced: 2 } } }),
      sum("c", { summary: { requests: 1, cost: { status: "no-usage", prices: "p1" } } }),
      oc("a", "Alpha", 1, "first"),
      oc("b", "Beta", 2, "second")
    ]);
    expect(idx.get("head", 1, 2)).toBeUndefined();
    expectMode(base, 0o700);
    for (const s of ["", "-wal", "-shm"]) {
      expectMode(`${file}${s}`, 0o600);
    }
    const raw = new DatabaseSync(file);
    expect(raw.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    raw.close();
    idx.close();

    const again = openIndex({ summaryVersion: 1, file });
    expect(again.get("a", 10, 1_758_000_000_123.456)).toEqual(priced);
    expect(again.get("b", 10, 1_000)?.cost).toEqual({ status: "none", prices: "p1", unpriced: 2 });
    expect(again.get("c", 10, 1_000)?.cost).toEqual({ status: "no-usage", prices: "p1" });
    expect(again.get("a", 11, 1_758_000_000_123.456)).toBeUndefined();
    expect(again.search("first")).toEqual(["db-a"]);
    again.remove(["db-a"]);
    expect(again.search("first")).toEqual([]);
    expect(again.search("second")).toEqual(["db-b"]);
    again.close();

    const v2 = openIndex({ summaryVersion: 2, file });
    expect(v2.get("b", 10, 1_000)).toBeUndefined();
    expect(v2.rows().find((r) => r.traceId === "b")?.title).toBe("Fix the auth refresh");
    v2.close();
    const bump = new DatabaseSync(file);
    bump.exec("PRAGMA user_version = 9");
    bump.close();
    const rebuilt = openIndex({ summaryVersion: 1, file });
    expect(rebuilt.rows()).toEqual([]);
    rebuilt.close();
    writeFileSync(file, "not a database");
    const rec = openIndex({ summaryVersion: 1, file });
    rec.putSummaries([sum("r", { title: "Recovered" })]);
    expect(rec.search("Recovered")).toEqual(["r"]);
    expectMode(file, 0o600);
  });

  it("searches Unicode/FTS safely, recovers damaged rows, and indexes event content with caps and >2^53 rowids", async () => {
    const file = join(await bag.dir(), "fts.sqlite");
    const idx = openIndex({ summaryVersion: 1, file });
    idx.putSummaries([
      sum("en", { title: "Fix auth", prompts: ["Check login"], summary: { turns: 2, contextShape: [1, 2] } }),
      sum("zh", { title: "修复登录", prompts: ["请帮我看看为什么失败"], summary: { turns: 3 } }),
      sum("de", { title: "Über Tests", prompts: ["haystack"] })
    ]);
    expect(["login", "为什么失败", "au", "ÜB"].map((q) => idx.search(q))).toEqual([["en"], ["zh"], ["en"], ["de"]]);
    expect(idx.search('auth" OR "x')).toEqual([]);
    expect(idx.search("\u0000")).toBeUndefined();

    const raw = new DatabaseSync(file);
    try {
      raw.exec(`UPDATE sessions SET context_shape = 'not json' WHERE trace_id = 'en'`);
      raw.exec(`UPDATE sessions SET turns = 'many' WHERE trace_id = 'zh'`);
      expect(idx.get("en", 10, 1_000)).toEqual({ turns: 2 });
      expect(idx.get("zh", 10, 1_000)).toBeUndefined();
      raw.exec(`UPDATE sessions SET size = 'big' WHERE trace_id = 'zh'`);
      expect(
        idx
          .rows()
          .map((r) => r.traceId)
          .toSorted()
      ).toEqual(["de", "en"]);
      expect(raw.prepare("SELECT count(*) AS n FROM prompts WHERE trace_id = ?").get("zh")).toEqual({ n: 0 });
      raw.exec(`UPDATE sessions SET size = 'big' WHERE trace_id = 'de'`);
      raw.exec(`CREATE TRIGGER refuse BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END`);
      expect(idx.rows().map((r) => r.traceId)).toEqual(["en"]);
    } finally {
      raw.close();
    }

    const efile = join(await bag.dir(), "ev.sqlite");
    const eIdx = openIndex({ summaryVersion: 1, file: efile });
    const head = { agent: "opencode", path: "/w/db", traceId: "a", sessionId: "a", size: 0, mtimeMs: 100 };
    const other = { ...head, traceId: "b", sessionId: "b" };
    eIdx.putHeads([head, other]);
    const c = eIdx.content!;
    c.put(head, [ev('Über 失败 "OR" %_'), ev("Über again", 9)]);
    for (const q of ["über", "ÜB", "失败", "%_", '"OR"']) {
      expect([...c.search(q)]).toMatchObject([{ traceId: "a", position: 1 }]);
    }
    expect([...c.search('" OR "*')]).toEqual([]);
    expect(eIdx.search("Über")).toEqual([]);

    const fill = [0, 1, 2, 3].map((i) => ev(String(i).repeat(8192), i + 2));
    c.put(head, [ev("😁".repeat(2047) + "end😁out"), ...fill, ev("past")]);
    expect([...c.search("end")][0]!.text).toBe("😁".repeat(2047) + "end");
    expect([...c.search("out")]).toEqual([]);
    expect([...c.search("past")]).toEqual([]);
    c.put(
      other,
      Array.from({ length: 257 }, (_, i) => ev(`m-${i}`, i))
    );
    expect([...c.search("m-255")]).toHaveLength(1);
    expect([...c.search("m-256")]).toEqual([]);

    c.put(head, [ev("badrow")]);
    const db = new DatabaseSync(efile);
    try {
      db.prepare("UPDATE event_search SET position = ? WHERE text = ?").run("bad", "badrow");
      expect([...c.search("badrow")]).toEqual([]);
      eIdx.remove([head.traceId]);
      eIdx.putHeads([head]);
      db.prepare("UPDATE sessions SET id = ? WHERE trace_id = ?").run(2 ** 45, head.traceId);
    } finally {
      db.close();
    }
    c.put(head, [ev("hi-1"), ev("hi-2", 2)]);
    expect([...c.search("hi-2")]).toMatchObject([{ position: 2 }]);
    c.put(other, []);
    const warm = openIndex({ summaryVersion: 1, file: efile });
    expect([warm.content!.has(head), warm.content!.has(other)]).toEqual([true, true]);
    warm.putHeads([{ ...head, mtimeMs: 101 }]);
    expect(c.put(head, [ev("stale")])).toBe(false);
    expect([...warm.content!.search("hi-1")]).toEqual([]);
    expect(openIndex({ summaryVersion: 2, file: efile }).content!.has(other)).toBe(false);
  });

  it("reads under BEGIN EXCLUSIVE and survives concurrent multi-process writers on fresh and corrupt files", async () => {
    const file = join(await bag.dir(), "lock.sqlite");
    const seed = openIndex({ summaryVersion: 1, file });
    seed.putSummaries([sum("a")]);
    seed.close();

    const flag = "--disable-warning=ExperimentalWarning";
    const lockJs = `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(${JSON.stringify(file)}); db.exec("BEGIN EXCLUSIVE; UPDATE sessions SET title = 'h' WHERE trace_id = 'a'"); process.stdout.write('ok\\n'); setTimeout(() => { db.exec('ROLLBACK'); db.close() }, 3000)`;
    const holder = spawn(process.execPath, [flag, "-e", lockJs], { stdio: ["ignore", "pipe", "inherit"] });
    const exited = new Promise<void>((r) => holder.once("exit", () => r()));
    await new Promise<void>((r) => holder.stdout.once("data", () => r()));
    const idx = openIndex({ summaryVersion: 1, file });
    expect(idx.search("auth")).toEqual(["a"]);
    let err: unknown;
    try {
      idx.putSummaries([sum("b")]);
    } catch (e) {
      err = e;
    }
    expect(sqliteErrcode(err)).toBe(5);
    idx.close();
    holder.kill();
    await exited;

    const srcUrl = (n: string) => pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), n)).href;
    for (const corrupt of [false, true]) {
      const cdir = await bag.dir();
      const cfile = join(cdir, "c.sqlite");
      if (corrupt) {
        writeFileSync(cfile, "not a database");
      }
      const child = join(cdir, "w.mjs");
      const body = [
        `const { openSessionIndex } = await import(${JSON.stringify(srcUrl("session-index.ts"))})`,
        `const { isBusy } = await import(${JSON.stringify(srcUrl("session-index-schema.ts"))})`,
        `const { setTimeout } = await import('node:timers/promises')`,
        `const idx = openSessionIndex({ summaryVersion: 1, file: ${JSON.stringify(cfile)} })`,
        `if (idx.status !== 'open') { process.exit(2) }`,
        `const end = Date.now() + 5000`,
        `try { for (;;) { try { idx.putSummaries([{ traceId: 'r' + process.argv[2], agent: 'h', path: '/l/' + process.argv[2], size: 1, mtimeMs: 1, summary: { turns: 1 }, prompts: [] }]); break } catch (e) { if (!isBusy(e) || Date.now() >= end) { throw e } } await setTimeout(20) } } finally { idx.close() }`
      ].join("\n");
      writeFileSync(child, body);
      const runChild = (n: number) =>
        new Promise<number | null>((res) =>
          spawn(process.execPath, [flag, child, String(n)], { stdio: "ignore" }).on("close", res)
        );
      expect(await Promise.all([0, 1, 2, 3].map(runChild))).toEqual([0, 0, 0, 0]);
      const ids = openIndex({ summaryVersion: 1, file: cfile })
        .rows()
        .map((r) => r.traceId)
        .toSorted();
      expect(ids).toEqual(["r0", "r1", "r2", "r3"]);
    }
  }, 15_000);
});
