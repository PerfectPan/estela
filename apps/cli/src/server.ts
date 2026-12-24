import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createEstelaServer as createServer, type EstelaServer, type EstelaServerOptions } from "@rivus/estela-server";
import pkg from "../package.json" with { type: "json" };

/** `true` in `dist/cli.mjs` (`define` in the pack config); undeclared when Node runs `src/` directly. */
declare const ESTELA_BUNDLE: true;

const bundled = typeof ESTELA_BUNDLE !== "undefined";
const here = dirname(fileURLToPath(import.meta.url));

export const webDistDir = (): string => (bundled ? join(here, "web") : join(here, "../../web/dist"));

export const demoFixturePath = (): string =>
  bundled ? join(here, "fixtures/demo.trace.json") : join(here, "../../../fixtures/demo.trace.json");

export function createEstelaServer(options: Omit<EstelaServerOptions, "app">): EstelaServer {
  return createServer({
    ...options,
    app: {
      packageName: pkg.name,
      version: pkg.version,
      homepage: pkg.homepage,
      description: pkg.description,
      clientAssets: webDistDir()
    }
  });
}
