import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPluginReportShell, isDirectEntry, runWebBuild } from "../../../scripts/plugin-web-build.mjs";

if (!isDirectEntry(import.meta.url)) {
  throw new Error("build-ui.mjs must be run directly as a Node script");
}

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
const outFile = join(pluginDir, "dist/ui/panel.js");
const outIcon = join(pluginDir, "dist/ui/icon.png");

const outputs = await runWebBuild(
  "dim-build-ui",
  {
    lib: {
      entry: join(pluginDir, "src/client/panel.ts"),
      formats: ["es"],
      fileName: () => "panel.js"
    }
  },
  { output: { codeSplitting: false } }
);

const chunks = outputs.filter((item) => item.type === "chunk");
const fontAssets = outputs.filter((item) => item.type === "asset" && /\.woff2?$/i.test(item.fileName));
if (chunks.length !== 1) {
  throw new Error(`dim-build-ui: expected 1 chunk, got ${chunks.length}`);
}
if (fontAssets.length > 0) {
  throw new Error(`dim-build-ui: unexpected font assets (${fontAssets.map((a) => a.fileName).join(", ")})`);
}

await mkdir(dirname(outFile), { recursive: true });
await writeFile(outFile, chunks[0].code, "utf8");
await copyFile(join(pluginDir, "assets/icon.png"), outIcon);
await buildPluginReportShell({ pluginDir, label: "dim-build-report-shell" });
