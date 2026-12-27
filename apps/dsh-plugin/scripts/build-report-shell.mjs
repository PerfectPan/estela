import { buildPluginReportShell, isDirectEntry } from "../../../scripts/plugin-web-build.mjs";
import { pluginDir } from "./strip-fonts.mjs";

if (!isDirectEntry(import.meta.url)) {
  throw new Error("build-report-shell.mjs must be run directly as a Node script");
}

await buildPluginReportShell({
  pluginDir,
  entryRelPath: "src/report-shell/main.ts",
  label: "build-report-shell"
});
