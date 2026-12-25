import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { REPORT_DATA_PLACEHOLDER } from "@rivus/estela-core";
import { x } from "tinyexec";
import { describe, expect, it } from "vite-plus/test";
import * as z from "zod/mini";
import { DSH_VERSION } from "../src/contract/channel.ts";

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
const manifestSchema = z.object({
  name: z.string(),
  engines: z.object({ dsh: z.string(), node: z.string() }),
  exports: z.record(z.string(), z.string()),
  files: z.array(z.string()),
  dsh: z.object({ manifestVersion: z.number(), bundle: z.object({ patch: z.string() }) }),
  bin: z.optional(z.unknown()),
  dependencies: z.optional(z.unknown()),
  peerDependencies: z.optional(z.unknown())
});
const packSchema = z.object({ filename: z.string(), files: z.array(z.object({ path: z.string() })) });
const clientSchema = z.object({ inject: z.array(z.string()), apply: z.unknown() });
const ALLOWED_EXTERNALS = new Set(["react", "react/jsx-runtime"]);

function moduleSpecifiers(code: string): string[] {
  const re =
    /(?:^|[\n;])\s*import\s*['"]([^'"]+)['"]|(?:^|[\n;])\s*(?:import|export)(?:\s|[*{"])[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|(?:\bimport|\brequire)\(\s*['"]([^'"]+)['"]\s*\)/g;
  return [...new Set([...code.matchAll(re)].map((m) => m[1] ?? m[2] ?? m[3]).filter((s): s is string => Boolean(s)))];
}

describe("@rivus/dsh-estela built artifacts", () => {
  it("aligns engines.dsh with DSH_VERSION, ships zero deps, valid assets, and clean tarball", async () => {
    const m = z.parse(manifestSchema, JSON.parse(await readFile(join(pluginDir, "package.json"), "utf8")));
    expect([m.name, m.engines.dsh, m.dependencies, m.peerDependencies, m.bin]).toEqual([
      "@rivus/dsh-estela",
      `>=${DSH_VERSION} <0.3.0-0`,
      undefined,
      undefined,
      undefined
    ]);
    expect(Object.values(m.exports).every((t) => existsSync(join(pluginDir, t)))).toBe(true);

    const icon = await readFile(join(pluginDir, "assets/icon.png"));
    expect([icon.subarray(0, 8), icon.readUInt32BE(16)]).toEqual([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      icon.readUInt32BE(20)
    ]);

    const shots = z.parse(z.array(z.string()), JSON.parse(await readFile(join(pluginDir, "screenshots.json"), "utf8")));
    expect(shots.length >= 1 && shots.length <= 8).toBe(true);
    for (const rel of shots) {
      const [info, bytes] = await Promise.all([stat(join(pluginDir, rel)), readFile(join(pluginDir, rel))]);
      expect([
        info.isFile() && info.size <= 400 * 1024,
        bytes.subarray(0, 4).toString("ascii"),
        bytes.subarray(8, 12).toString("ascii")
      ]).toEqual([true, "RIFF", "WEBP"]);
    }

    const packDir = await mkdtemp(join(tmpdir(), "dsh-plugin-pack-"));
    try {
      const proc = await x("pnpm", ["pack", "--json", "--pack-destination", packDir], {
        nodeOptions: { cwd: pluginDir },
        nodePath: false,
        throwOnError: false
      });
      if (proc.exitCode !== 0) {
        throw new Error(`pnpm pack failed (${proc.exitCode}):\n${proc.stdout}${proc.stderr}`);
      }
      const listing = z
        .parse(packSchema, JSON.parse(proc.stdout))
        .files.map((f) => f.path)
        .toSorted();
      const required = [
        m.dsh.bundle.patch.replace(/^\.\//, ""),
        ..."dist/host.mjs dist/client.js dist/report-shell.html dist/THIRD-PARTY-NOTICES.txt assets/icon.png README.md LICENSE package.json".split(
          " "
        )
      ];
      const allowed = new Set(["package.json", ...m.files.filter((f) => !f.endsWith("/"))]);
      expect(required.every((r) => listing.includes(r))).toBe(true);
      expect(
        listing.every((f) => (allowed.has(f) || f.startsWith("assets/")) && !/^(?:src|scripts|test)\/|\.test\./.test(f))
      ).toBe(true);
    } finally {
      await rm(packDir, { recursive: true, force: true });
    }
  });

  it("keeps dist/host.mjs free of devframe/node:sqlite/@rivus/*, verifies report-shell CSP, and registers dist/client.js cleanly", async () => {
    const sample = `import 'a';import x from 'b';export{c}from'c';export*from'node:sqlite';export * as n from 'devframe/s';const d=await import('dyn');const e=require('cjs');export const name='@rivus/dsh-estela'`;
    expect(moduleSpecifiers(sample).toSorted()).toEqual(["a", "b", "c", "cjs", "devframe/s", "dyn", "node:sqlite"]);

    const [hostCode, shell, client] = (await Promise.all(
      ["dist/host.mjs", "dist/report-shell.html", "dist/client.js"].map((f) => readFile(join(pluginDir, f), "utf8"))
    )) as [string, string, string];
    const specs = moduleSpecifiers(hostCode);
    expect(
      specs.some((s) => s === "devframe" || s.startsWith("devframe/") || s === "node:sqlite" || s.startsWith("@rivus/"))
    ).toBe(false);
    expect(
      Object.keys(
        (await import(pathToFileURL(join(pluginDir, "dist/host.mjs")).href)) as Record<string, unknown>
      ).toSorted()
    ).toEqual(["apply", "inject", "name"]);

    expect(shell.includes(REPORT_DATA_PLACEHOLDER) && shell.includes("<style>") && !/\.woff2?\b/i.test(shell)).toBe(
      true
    );
    expect(["<base ", "@font-face", "devframe"].some((b) => shell.includes(b))).toBe(false);
    const script = /<script type="module">([\s\S]+)<\/script>/.exec(shell)?.[1];
    expect(script).toBeDefined();
    const hash = createHash("sha256").update(script!, "utf8").digest("base64");
    expect(
      [`script-src 'sha256-${hash}'`, "default-src 'none'", "connect-src 'none'", "base-uri 'none'"].every((d) =>
        shell.includes(d)
      )
    ).toBe(true);
    expect(client.includes(REPORT_DATA_PLACEHOLDER) || client.includes("report-shell.html")).toBe(false);

    const loaded: Array<{ id: string; factory: (req: (id: string) => unknown) => unknown }> = [];
    const doc = { addEventListener() {} };
    const win: Record<string, unknown> = {
      document: doc,
      __ModuleLoader__: { load: (e: (typeof loaded)[number]) => loaded.push(e) }
    };
    const sandbox: Record<string, unknown> = { window: win, self: win, document: doc, HTMLElement: class {} };
    sandbox.globalThis = sandbox;
    const [globalsBefore, windowBefore] = [
      Object.getOwnPropertyNames(sandbox).toSorted(),
      Object.getOwnPropertyNames(win).toSorted()
    ];
    vm.runInContext(client, vm.createContext(sandbox), { filename: "client.js" });
    expect([loaded.length, loaded[0]?.id, typeof loaded[0]?.factory]).toEqual([1, "@rivus/dsh-estela", "function"]);

    const required: string[] = [];
    const fakeReq = (id: string): unknown => {
      if (!ALLOWED_EXTERNALS.has(id)) {
        throw new Error(`unexpected require(${JSON.stringify(id)}) in dist/client.js`);
      }
      required.push(id);
      return {};
    };
    expect(() => fakeReq("unavailable-module")).toThrow('unexpected require("unavailable-module")');
    const exported = z.parse(clientSchema, loaded[0]!.factory(fakeReq));
    expect([required, typeof exported.apply, Array.from(exported.inject)]).toEqual([
      ["react"],
      "function",
      ["slots", "connection", "theme", "locale", "sessions"]
    ]);
    expect(
      Object.getOwnPropertyNames(sandbox).filter((n) => !globalsBefore.includes(n) && n !== "__zod_globalConfig")
    ).toEqual([]);
    expect(Object.getOwnPropertyNames(win).toSorted()).toEqual(windowBefore);
  });
});
