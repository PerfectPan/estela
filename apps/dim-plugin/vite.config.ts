import { fileURLToPath } from "node:url";
import process from "node:process";
import { defineConfig } from "vite-plus";
import solid from "vite-plugin-solid";
import { thirdPartyNotices } from "../../scripts/third-party-notices.mjs";

const dimPackageDir = fileURLToPath(new URL(".", import.meta.url));
const sharedWebSrc = fileURLToPath(new URL("../web/src", import.meta.url));
const isSmokeRun = process.env.ESTELA_DIM_SMOKE === "1";

const DIM_NOTICES_INTRO: readonly string[] = [
  "Notices for the self-contained Dim session panel package (@rivus/dim-estela).",
  "Every runtime library used by dist/host.mjs — including @arcships/rutis — is inlined,",
  "and the first section lists them together with rolldown's emitted helpers.",
  "The second section covers inputs to dist/ui/panel.js and dist/report-shell.html;",
  "unused code from those packages may be removed during bundling.",
  "The final section attributes code adapted directly into Estela sources."
];

export default defineConfig({
  pack: [
    {
      entry: { host: "./src/host/index.ts" },
      target: "node24",
      // Fail build if Rolldown leaves an unresolved import external.
      failOnWarn: true,
      define: { ESTELA_DIM_BUNDLE: "true" },
      deps: {
        alwaysBundle: [/^@rivus\//, "@arcships/rutis", "zod"],
        onlyBundle: false
      },
      plugins: [
        thirdPartyNotices({
          packageName: "@rivus/dim-estela",
          bundleLabel: "dist/host.mjs",
          webLabel: "dist/ui/panel.js and dist/report-shell.html",
          intro: DIM_NOTICES_INTRO,
          packPackage: dimPackageDir
        })
      ]
    }
  ],
  plugins: [solid()],
  resolve: {
    alias: { "@": sharedWebSrc }
  },
  test: {
    environment: "node",
    // Keep `test/dim.smoke.ts` in `include` so static analyzers see the smoke entry while `exclude`
    // keeps it out of `pnpm test` unless `ESTELA_DIM_SMOKE=1` selects the smoke run.
    include: isSmokeRun ? ["test/dim.smoke.ts"] : ["src/**/*.test.ts", "test/**/*.test.ts", "test/dim.smoke.ts"],
    exclude: isSmokeRun ? [] : ["**/node_modules/**", "test/dim.smoke.ts"],
    globalSetup: ["./test/global-setup.ts"],
    testTimeout: isSmokeRun ? 300_000 : 120_000,
    hookTimeout: isSmokeRun ? 300_000 : 120_000
  }
});
