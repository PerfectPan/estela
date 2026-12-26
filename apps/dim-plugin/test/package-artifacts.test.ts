import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REPORT_DATA_PLACEHOLDER } from "@rivus/estela-core";
import { x } from "tinyexec";
import { describe, expect, it } from "vite-plus/test";
import * as z from "zod/mini";

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pkgSchema = z.object({
  name: z.string(),
  private: z.boolean(),
  publishConfig: z.object({ access: z.string() }),
  exports: z.record(z.string(), z.string()),
  bin: z.optional(z.unknown()),
  dependencies: z.optional(z.unknown()),
  peerDependencies: z.optional(z.unknown())
});
const dimManifestSchema = z.object({
  code: z.object({ entry: z.string(), inject: z.array(z.string()) }),
  ui: z.object({
    root: z.string(),
    panels: z.array(z.object({ icon: z.string(), methods: z.array(z.object({ name: z.string() })) }))
  }),
  dependencies: z.optional(z.unknown())
});
const packOutputSchema = z.object({ files: z.array(z.object({ path: z.string() })) });

const collectSpecifiers = (code: string): string[] => [
  ...new Set(
    [
      ...code.matchAll(
        /(?:^|[\n;])\s*import\s*['"]([^'"]+)['"]|(?:^|[\n;])\s*(?:import|export)(?:\s|[*{"])[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|(?:\bimport|\brequire)\(\s*['"]([^'"]+)['"]\s*\)/g
      )
    ]
      .map((m) => m[1] ?? m[2] ?? m[3])
      .filter((s): s is string => Boolean(s))
  )
];
const isSquarePng = (b: Buffer) =>
  b.length >= 24 &&
  b.subarray(0, 8).equals(PNG_MAGIC) &&
  b.readUInt32BE(16) > 0 &&
  b.readUInt32BE(16) === b.readUInt32BE(20);

describe("@rivus/dim-estela built artifacts", () => {
  it("ships a zero-dependency package, valid manifest, PNG icons, and clean tarball", async () => {
    const pkg = z.parse(pkgSchema, JSON.parse(await readFile(join(pluginDir, "package.json"), "utf8")));
    expect(pkg).toMatchObject({ name: "@rivus/dim-estela", private: true, publishConfig: { access: "public" } });
    expect([pkg.dependencies, pkg.peerDependencies, pkg.bin]).toEqual([undefined, undefined, undefined]);
    expect(Object.values(pkg.exports).every((target) => existsSync(join(pluginDir, target)))).toBe(true);

    const manifest = z.parse(dimManifestSchema, JSON.parse(await readFile(join(pluginDir, "dim-plugin.json"), "utf8")));
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.code.entry).toBe("dist/host.mjs");
    expect(manifest.code.inject).toContain("partRegistry");
    expect(manifest.ui.root).toBe("dist/ui");
    expect(manifest.ui.panels[0]?.icon).toBe("icon.png");
    expect(manifest.ui.panels[0]?.methods.map((m) => m.name)).toEqual([
      "session.estela.view",
      "session.estela.event",
      "session.estela.report"
    ]);

    const [assetIcon, uiIcon] = await Promise.all([
      readFile(join(pluginDir, "assets/icon.png")),
      readFile(join(pluginDir, "dist/ui/icon.png"))
    ]);
    expect([isSquarePng(assetIcon), isSquarePng(uiIcon)]).toEqual([true, true]);

    const packDir = await mkdtemp(join(tmpdir(), "dim-plugin-pack-"));
    try {
      const proc = await x("pnpm", ["pack", "--json", "--pack-destination", packDir], {
        nodeOptions: { cwd: pluginDir },
        nodePath: false,
        throwOnError: false
      });
      if (proc.exitCode !== 0) {
        throw new Error(`pnpm pack failed (${proc.exitCode}):\n${proc.stdout}${proc.stderr}`);
      }
      const listing = z.parse(packOutputSchema, JSON.parse(proc.stdout)).files.map((f) => f.path);
      for (const file of [
        "dim-plugin.json",
        "dist/host.mjs",
        "dist/ui/panel.js",
        "dist/ui/icon.png",
        "dist/report-shell.html",
        "dist/THIRD-PARTY-NOTICES.txt",
        "assets/icon.png",
        "README.md",
        "LICENSE",
        "package.json"
      ]) {
        expect(listing).toContain(file);
      }
      expect(listing.some((f) => /^(?:src|scripts|test)\/|\.test\./.test(f))).toBe(false);
    } finally {
      await rm(packDir, { recursive: true, force: true });
    }
  });

  it("keeps dist/host.mjs self-contained, dist/ui/panel.js external/font-free, and report-shell CSP valid", async () => {
    const [hostCode, panelCode, shellHtml] = await Promise.all([
      readFile(join(pluginDir, "dist/host.mjs"), "utf8"),
      readFile(join(pluginDir, "dist/ui/panel.js"), "utf8"),
      readFile(join(pluginDir, "dist/report-shell.html"), "utf8")
    ]);
    const forbidden = (s: string) =>
      s === "devframe" ||
      s.startsWith("devframe/") ||
      s === "node:sqlite" ||
      s === "@arcships/rutis" ||
      s.startsWith("@rivus/");
    expect(collectSpecifiers(hostCode).filter(forbidden)).toEqual([]);
    expect(collectSpecifiers(panelCode)).toEqual([]);
    expect(/@fontsource|\.woff2?\b/i.test(panelCode)).toBe(false);
    expect(panelCode.includes("report-shell.html") || panelCode.includes(REPORT_DATA_PLACEHOLDER)).toBe(false);

    expect(shellHtml.includes(REPORT_DATA_PLACEHOLDER) && shellHtml.includes("<style>")).toBe(true);
    expect(/\.woff2?\b/i.test(shellHtml) || shellHtml.includes("@font-face") || shellHtml.includes("devframe")).toBe(
      false
    );
    const script = /<script type="module">([\s\S]+)<\/script>/.exec(shellHtml)?.[1];
    expect(script).toBeDefined();
    const expectedHash = createHash("sha256").update(script!, "utf8").digest("base64");
    for (const directive of [
      `script-src 'sha256-${expectedHash}'`,
      "default-src 'none'",
      "connect-src 'none'",
      "base-uri 'none'"
    ]) {
      expect(shellHtml).toContain(directive);
    }
  });
});
