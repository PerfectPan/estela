import { createNodePlatform } from "@rivus/agent-kit/node";
import { CURRENT_TRACE_ID } from "@rivus/estela-core";
import { rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { claudeUser, fixturePath, tempBag, traceOf, userEv } from "../../test/support/helpers.ts";
import { loadSession } from "../sessions/load.ts";
import { traceIdOf as sessionTraceIdOf } from "../sessions/target.ts";
import { createEstelaCore, traceIdOf } from "./estela-core.ts";

const plainFixture = fixturePath("claude-code", "plain/session.jsonl");
const compFixture = fixturePath("claude-code", "compaction/session.jsonl");
const bag = tempBag("core-");
afterEach(() => bag.clean());

describe("createEstelaCore", () => {
  it("isolates cores, toggles redacts for views while always redacting reports/errors, and handles original-read failures", async () => {
    const [homeA, homeB] = [await bag.dir("core-a-"), await bag.dir("core-b-")];
    const idA = traceIdOf({ agent: "claude-code", path: plainFixture });
    const idB = traceIdOf({ agent: "claude-code", path: compFixture });
    expect(idA).toBe(sessionTraceIdOf({ agent: "claude-code", path: plainFixture }));

    const mk = (home: string, id: string, path: string, redacts = true) =>
      createEstelaCore({
        platform: createNodePlatform({ home, env: {} }),
        redacts,
        resolve: (q) => (q === id ? { key: id, target: { path } } : undefined)
      });
    const [coreA, coreB] = [mk(homeA, idA, plainFixture), mk(homeB, idB, compFixture)];
    const [viewA, viewB] = await Promise.all([coreA.store.view(idA), coreB.store.view(idB)]);
    expect(viewA.trace.session.id).not.toBe(viewB.trace.session.id);
    await expect(coreA.store.view(idB)).rejects.toThrow(`unknown trace id: ${idB}`);

    const traceA = await loadSession({ path: plainFixture }, { platform: coreA.platform });
    await coreA.seed({ key: idA, target: { path: plainFixture } }, traceA);
    expect((await coreA.store.view(CURRENT_TRACE_ID)).trace.session.id).toBe(traceA.session.id);
    await expect(coreB.store.view(CURRENT_TRACE_ID)).rejects.toThrow(`unknown trace id: ${CURRENT_TRACE_ID}`);

    const [file, pHome] = [join(homeA, "session.jsonl"), homedir()];
    const content = `Read ${join(homeA, "secret.txt")} and ${join(pHome, ".ssh/id_rsa")} sk-abcdefghijklmnop`;
    await writeFile(file, `${claudeUser(join(homeA, "w"), content)}\n`);
    const tid = traceIdOf({ agent: "claude-code", path: file });
    const [red, raw] = [mk(homeA, tid, file, true), mk(homeA, tid, file, false)];

    const sample = `at ${join(homeA, "a")} and ${join(pHome, "b")} sk-abcdefghijklmnop`;
    expect(red.redact(sample)).not.toContain("sk-");
    expect(raw.redact(sample)).toBe(sample);
    expect(JSON.stringify(await red.store.view(tid))).not.toContain("sk-abcdefghijklmnop");
    expect(JSON.stringify(await raw.store.view(tid))).toContain("sk-abcdefghijklmnop");

    const reportJson = JSON.stringify(await raw.report(tid, "zh-CN"));
    for (const s of [
      homeA,
      JSON.stringify(homeA).slice(1, -1),
      pHome,
      JSON.stringify(pHome).slice(1, -1),
      "sk-abcdefghijklmnop"
    ]) {
      expect(reportJson).not.toContain(s);
    }
    expect(reportJson).toContain(JSON.stringify(join("~", "secret.txt")).slice(1, -1));
    const err: unknown = await raw
      .report(`bad ${join(homeA, "file.jsonl")} sk-abcdefghijklmnop`)
      .catch((r: unknown) => r);
    expect(err instanceof Error && err.message.includes(join("~", "file.jsonl")) && !err.message.includes("sk-")).toBe(
      true
    );

    const cases: [string, boolean][] = [
      ["invalid-json", false],
      ["removed", false],
      ["invalid-json", true],
      ["removed", true]
    ];
    for (const [fault, compressed] of cases) {
      const h = await bag.dir("orig-");
      const path = join(h, "s.jsonl");
      const original = { type: "user", text: "original" };
      const text = JSON.stringify(original);
      await writeFile(path, compressed ? zstdCompressSync(Buffer.from(text)) : text);
      const plat = createNodePlatform({ home: h, env: {} });
      let fail = false;
      const source = {
        file: path,
        offset: 0,
        length: Buffer.byteLength(text),
        line: 1,
        ...(compressed ? { codec: "zstd" as const } : {})
      };
      const trace = traceOf([{ ...userEv("e", 0, "original"), original, source }], { capabilities: [] });
      const read: typeof plat.fs.read = async function* (f, range) {
        if (fail) {
          if (fault === "removed") {
            await rm(f);
          } else {
            yield new TextEncoder().encode("invalid json");
            return;
          }
        }
        yield* plat.fs.read(f, range);
      };
      const c = createEstelaCore({ redacts: false, platform: { ...plat, fs: { ...plat.fs, read } } });
      await c.seed({ key: "s", target: { agent: "test", path } }, trace);
      fail = true;
      const ev = await c.store.event("current", "e");
      expect(ev.originalStatus === "unavailable" && Boolean(ev.reason)).toBe(true);
    }
  });
});
