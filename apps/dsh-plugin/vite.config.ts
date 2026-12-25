import process from "node:process";
import { fileURLToPath } from "node:url";
import solid from "vite-plugin-solid";
import { defineConfig } from "vite-plus";
import { thirdPartyNotices } from "../../scripts/third-party-notices.mjs";

const webSrc = fileURLToPath(new URL("../web/src", import.meta.url));
const smoke = process.env.ESTELA_DSH_SMOKE === "1";

// Rolldown only warns about an import it cannot resolve and leaves it external, which would ship a broken bundle.
const failOnWarn = true;

const PLUGIN_NOTICES_INTRO: readonly string[] = [
  "dist/host.mjs bundles the packages in the first section; rolldown is listed there",
  "for the runtime helpers it writes into it. dist/client.js and dist/report-shell.html are built from",
  "the packages in the second section; it may list a package whose code was tree-shaken away.",
  "react is supplied by DeepSeek Harness at runtime through its module loader.",
  "The last section covers code adapted into the Estela sources themselves."
];

export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: {
      "@": webSrc
    }
  },
  pack: [
    {
      entry: { host: "./src/host/index.ts" },
      target: "node24",
      failOnWarn,
      define: { ESTELA_DSH_BUNDLE: "true" },
      deps: { alwaysBundle: [/^@rivus\//, "zod", "es-toolkit"] },
      plugins: [
        thirdPartyNotices({
          packageName: "@rivus/dsh-estela",
          bundleLabel: "dist/host.mjs",
          webLabel: "dist/client.js and dist/report-shell.html",
          intro: PLUGIN_NOTICES_INTRO,
          packPackage: fileURLToPath(new URL(".", import.meta.url))
        })
      ]
    }
  ],
  test: {
    environment: "node",
    // Keep `test/dsh.smoke.ts` in `include` so static analyzers see the smoke entry while `exclude`
    // keeps it out of `pnpm test` unless `ESTELA_DSH_SMOKE=1` selects the smoke run.
    include: smoke ? ["test/dsh.smoke.ts"] : ["src/**/*.test.ts", "test/**/*.test.ts", "test/dsh.smoke.ts"],
    exclude: smoke ? [] : ["**/node_modules/**", "test/dsh.smoke.ts"],
    globalSetup: ["./test/global-setup.ts"],
    testTimeout: smoke ? 300_000 : 120_000,
    hookTimeout: smoke ? 300_000 : 120_000
  }
});
