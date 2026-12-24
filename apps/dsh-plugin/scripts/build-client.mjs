import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDirectEntry, pluginDir, runWebBuild } from "./strip-fonts.mjs";

if (!isDirectEntry(import.meta.url)) {
  throw new Error("build-client.mjs must be run directly as a Node script");
}

const outFile = join(pluginDir, "dist/client.js");
const outputs = await runWebBuild(
  "build-client",
  { lib: { entry: join(pluginDir, "src/client/index.ts"), formats: ["cjs"], fileName: () => "client.js" } },
  { external: ["react", "react/jsx-runtime"], output: { codeSplitting: false } }
);
const chunks = outputs.filter((item) => item.type === "chunk");
if (chunks.length !== 1) {
  throw new Error(`build-client: expected 1 chunk, got ${chunks.length}`);
}
const wrapped = `window.__ModuleLoader__.load({\n  id: '@rivus/dsh-estela',\n  factory(require) {\n    var module = { exports: {} };\n    var exports = module.exports;\n${chunks[0].code}\n    return module.exports;\n  },\n});\n`;
await mkdir(dirname(outFile), { recursive: true });
await writeFile(outFile, wrapped, "utf8");
