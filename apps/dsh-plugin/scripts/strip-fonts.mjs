import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export { isDirectEntry, runWebBuild } from "../../../scripts/plugin-web-build.mjs";
export const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
