import type { FixtureHome } from "../fixture-home.ts";
import type { Run } from "../prepare-run.ts";
import { join } from "node:path";
import process from "node:process";
import { buildFixtureHome } from "../fixture-home.ts";
import { prepareRun, repo } from "../prepare-run.ts";

export interface E2eContext extends Run {
  repo: string;
  homes: { main: FixtureHome; noCodex: FixtureHome };
}

export const CONTEXT_ENV = "ESTELA_E2E_CONTEXT";

export default async function globalSetup(): Promise<() => Promise<void>> {
  const { context, cleanup } = await prepareRun("e2e", "ESTELA_E2E_KEEP", async (root) => ({
    repo,
    homes: {
      main: await buildFixtureHome(join(root, "home"), repo, { browser: true }),
      noCodex: await buildFixtureHome(join(root, "home-no-codex"), repo, { browser: true, codex: false })
    }
  }));
  process.env[CONTEXT_ENV] = JSON.stringify(context satisfies E2eContext);
  return cleanup;
}
