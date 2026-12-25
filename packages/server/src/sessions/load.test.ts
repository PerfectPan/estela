import type { SessionAdapter } from "@rivus/agent-kit/sessions";
import { createNodePlatform } from "@rivus/agent-kit/node";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { zstdCompressSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { claudeUser, fixturePath, REPO, SRC, tempBag, traceOf } from "../../test/support/helpers.ts";
import { createEstelaCore } from "../core/estela-core.ts";
import { builtinAdapters } from "./adapters.ts";
import { loadSession } from "./load.ts";
import {
  createShellPlatform,
  decompressZstdBounded,
  hardenPlatform,
  MAX_CANONICAL_TRACE_BYTES
} from "./node-platform.ts";
import { loadErrorMessage, loadFailure, parseReadFailure } from "./read-failure.ts";
import { homeRedaction } from "./redaction.ts";
import { parseSessionTarget, toKitPath, traceIdOf } from "./target.ts";

const bag = tempBag("load-");
afterEach(() => bag.clean());

const canonicalHook = (payload: Record<string, unknown>) =>
  JSON.stringify(
    traceOf([{ id: "e1", seq: 0, ts: 1, kind: "hook", payload: payload as never, source: SRC }], {
      agent: "demo",
      capabilities: [],
      agents: []
    })
  );

describe("target, read-failure, hardening, and loadSession", () => {
  it("pins traceIdOf/targets, formats read failures, bounds zstd bombs, and hardens readonly SQLite", async () => {
    expect(traceIdOf({ agent: "claude-code", path: "/u/me/.claude/projects/p/s.jsonl" })).toBe(
      "61f12b7471b498527580d9be"
    );
    expect(traceIdOf({ agent: "grok", path: "/u/me/.grok/sessions/a/b.jsonl", sessionId: "s2" })).toBe(
      "8add3d2f035cb7c5c365734c"
    );
    if (process.platform === "win32") {
      const a = traceIdOf({ agent: "claude-code", path: "C:/Users/me/.claude/p/s.jsonl" });
      expect(a).toBe(traceIdOf({ agent: "claude-code", path: "C:\\Users\\me\\.claude\\p\\s.jsonl" }));
    }
    expect(toKitPath("C:\\Users\\me/.claude", "win32")).toBe("C:/Users/me/.claude");
    expect(toKitPath("/u/a\\b", "linux")).toBe("/u/a\\b");
    expect(parseSessionTarget("/logs/a#b.jsonl#s1")).toEqual({ path: "/logs/a#b.jsonl", sessionId: "s1" });
    expect(parseSessionTarget("#notes.jsonl")).toEqual({ path: "#notes.jsonl" });
    expect(parseSessionTarget("/logs/a.jsonl#")).toEqual({ path: "/logs/a.jsonl" });

    const me = homeRedaction("/u/me").text;
    const ug = {
      _tag: "UnknownFormatGeneration" as const,
      agent: "claude-code",
      file: "/u/me/.claude/s.jsonl",
      line: 3
    };
    expect(loadErrorMessage(ug, "/u/me/.claude/s.jsonl")).toBe(
      "claude-code: /u/me/.claude/s.jsonl:3: unknown format generation"
    );
    expect(loadFailure(ug, me, "/u/me/.claude/s.jsonl")).toEqual({
      file: "~/.claude/s.jsonl",
      line: 3,
      reason: "unknown format generation"
    });
    expect(parseReadFailure("disk read failed", me, "/u/me/s.jsonl")).toEqual({
      file: "~/s.jsonl",
      reason: "disk read failed"
    });
    const nf = loadFailure({ _tag: "SessionNotFound", path: "/u/me/s.jsonl" }, me, "/u/me/s.jsonl");
    expect(nf).toEqual({ file: "~/s.jsonl", reason: "session file does not exist" });

    const [a, b] = [Buffer.from('{"a":1}\n'), Buffer.from('{"b":2}\n')];
    expect(decompressZstdBounded(Buffer.concat([zstdCompressSync(a), zstdCompressSync(b)]), 1024)).toEqual(
      Buffer.concat([a, b])
    );
    expect(() => decompressZstdBounded(zstdCompressSync(Buffer.alloc(10 * 1024 * 1024)), 1024 * 1024)).toThrow(
      "1 MB decompression limit"
    );
    const chunk = zstdCompressSync(Buffer.alloc(600, 0x41));
    expect(() => decompressZstdBounded(Buffer.concat([chunk, chunk]), 1024)).toThrow("1024-byte decompression limit");

    const dir = await bag.dir();
    const dbPath = join(dir, "s.sqlite");
    const plat = createShellPlatform({ home: dir, env: {} });
    expect(hardenPlatform(plat)).toBe(plat);
    const rw = plat.sqlite!.open(dbPath);
    rw.exec("CREATE TABLE t (x INTEGER)");
    rw.close();
    const pragmas = (readonly: boolean) => {
      const db = plat.sqlite!.open(dbPath, { readonly });
      const out = [db.prepare("PRAGMA trusted_schema").get(), db.prepare("PRAGMA cell_size_check").get()];
      db.close();
      return out;
    };
    expect(pragmas(true)).toEqual([{ trusted_schema: 0 }, { cell_size_check: 1 }]);
    expect(pragmas(false)).toEqual([{ trusted_schema: 1 }, { cell_size_check: 0 }]);
  });

  it("detects/routes adapters with progress, loads canonical traces with fallthrough, and rejects oversized/bad inputs", async () => {
    const plat = createNodePlatform({ home: "/u/me", env: {} });
    const geminiPath = fixturePath("gemini-cli", "plain/chats/session-1.jsonl");
    expect((await loadSession({ path: geminiPath }, { platform: plat })).agent).toBe("gemini-cli");
    await expect(loadSession({ path: geminiPath, agent: "claude-code" }, { platform: plat })).rejects.toThrow(
      "unknown format generation"
    );

    const dir = await bag.dir();
    await mkdir(join(dir, "chats"));
    const claude = join(dir, "chats/claude.jsonl");
    await cp(fixturePath("claude-code", "plain/session.jsonl"), claude);
    const claudeT = await loadSession({ path: claude }, { platform: plat });
    expect([claudeT.agent, claudeT.events.length, claudeT.events[0]!.original !== undefined]).toEqual([
      "claude-code",
      9,
      true
    ]);

    const legacy = join(dir, "chats/session-legacy.json");
    const recs = (await readFile(geminiPath, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as unknown);
    await writeFile(legacy, JSON.stringify({ sessionId: "legacy", projectHash: "test", messages: recs.slice(1) }));
    const legAuto = await loadSession({ path: legacy }, { platform: plat });
    expect(legAuto).toEqual(await loadSession({ path: legacy, agent: "gemini-cli" }, { platform: plat }));

    const builtin = builtinAdapters["claude-code"]!;
    const reads: string[] = [];
    const custom: SessionAdapter = {
      ...builtin,
      agent: "custom-code",
      detect: async () => false,
      load: async (f, ref, o) => {
        reads.push(ref.agent);
        return builtin.load(f, { ...ref, agent: builtin.agent }, o);
      }
    };
    const target = { agent: "custom-code", path: claude };
    const directP: number[] = [];
    await loadSession(target, {
      platform: plat,
      adapters: { "custom-code": custom },
      onProgress: (n) => directP.push(n)
    });
    const core = createEstelaCore({
      platform: plat,
      adapters: { "custom-code": custom },
      redacts: false,
      resolve: () => ({ key: "c", target })
    });
    const h = await core.store.open("c", {});
    if (h.cached) {
      throw new Error("expected uncached");
    }
    const storeP: number[] = [];
    h.onProgress(({ bytesRead }) => storeP.push(bytesRead));
    await Promise.all([core.store.view("c"), h.done]);
    expect(storeP.slice(0, -1)).toEqual(directP);
    expect(reads).toEqual(["custom-code", "custom-code"]);

    const [ug, grok, txt] = [join(dir, "ug.jsonl"), join(dir, "grok"), join(dir, "notes.txt")];
    await mkdir(grok);
    await Promise.all([
      writeFile(ug, `${JSON.stringify({ type: "user", formatVersion: 2, uuid: "u1", sessionId: "s" })}\n`),
      writeFile(join(grok, "summary.json"), '{"chat_format_version":2}\n'),
      writeFile(join(grok, "updates.jsonl"), ""),
      writeFile(txt, "not a session\n")
    ]);
    const badLoads: [Parameters<typeof loadSession>[0], string | RegExp][] = [
      [{ path: ug }, `claude-code: ${toKitPath(ug)}:1: unknown format generation`],
      [{ agent: "nosuch", path: ug }, "no session adapter for nosuch"],
      [{ agent: "claude-code", path: grok }, /EISDIR/],
      [{ path: txt }, `No adapter accepted ${txt}`],
      [{ path: join(dir, "missing.jsonl"), sessionId: "s1" }, "missing.jsonl#s1 does not exist"]
    ];
    for (const [t, msg] of badLoads) {
      await expect(loadSession(t, { platform: plat })).rejects.toThrow(msg);
    }
    const ctrl = new AbortController();
    ctrl.abort(new Error("stop"));
    await expect(loadSession({ path: ug }, { platform: plat, signal: ctrl.signal })).rejects.toThrow("stop");

    const demoPath = join(REPO, "fixtures/demo.trace.json");
    expect(await loadSession({ path: demoPath }, { platform: plat })).toEqual(
      JSON.parse(await readFile(demoPath, "utf8"))
    );
    const [valid, broken, fall] = [
      join(dir, "valid.trace.json"),
      join(dir, "broken.trace.json"),
      join(dir, "fall.jsonl")
    ];
    await Promise.all([
      writeFile(valid, canonicalHook({ type: "hook_success", name: "PreToolUse" })),
      writeFile(broken, canonicalHook({ name: "PreToolUse" })),
      writeFile(fall, `${JSON.stringify({ schema: "estela", truncated: true })}\n${claudeUser("/w", "hi")}\n`)
    ]);
    expect((await loadSession({ path: valid }, { platform: plat })).events).toHaveLength(1);
    await expect(loadSession({ path: broken }, { platform: plat })).rejects.toThrow(`No adapter accepted ${broken}`);
    await expect(loadSession({ path: fall }, { platform: plat })).rejects.toThrow("unknown format generation");

    const hugeFs = {
      ...plat.fs,
      stat: async (f: string, o?: { readonly followSymlinks?: boolean }) => {
        const a = await plat.fs.stat(f, o);
        return f === valid && a ? { ...a, size: MAX_CANONICAL_TRACE_BYTES + 1 } : a;
      },
      read: (f: string, r?: { readonly start: number; readonly end?: number }) => {
        if (f === valid && r?.end === undefined) {
          throw new Error("must not read full");
        }
        return plat.fs.read(f, r);
      }
    };
    await expect(loadSession({ path: valid }, { platform: { ...plat, fs: hugeFs } })).rejects.toThrow(
      "canonical trace file exceeds the 256 MB limit"
    );
  });
});
