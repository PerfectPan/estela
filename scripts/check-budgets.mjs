#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { BUDGETS, LARGE_SESSION_BYTES, SESSIONS_PER_AGENT } from "./budgets/budgets.mjs";
import { startServer } from "./budgets/cli-server.mjs";
import { measureSizes } from "./budgets/sizes.mjs";
import { writeSyntheticHome } from "./budgets/synthetic-home.mjs";

const HELP = `Usage: node scripts/check-budgets.mjs [--help]\nChecks ${SESSIONS_PER_AGENT * 2} sessions, ${Math.round(LARGE_SESSION_BYTES / 1e6)} MB rollout, and artifact sizes against scripts/budgets/budgets.mjs.\n`;
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  process.stdout.write(HELP);
  process.exit(0);
}
if (process.argv.length > 2) {
  process.stderr.write(`check-budgets: unknown argument ${process.argv[2]}\n\n${HELP}`);
  process.exit(2);
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const requireBuilt = (paths, hint) => {
  if (paths.some((p) => !existsSync(join(root, p)))) {
    process.stderr.write(`check-budgets: ${hint}\n`);
    process.exit(1);
  }
};
requireBuilt(
  ["apps/cli/dist/cli.mjs", "apps/cli/dist/web/assets"],
  'apps/cli/dist is missing. Run "pnpm build" first.'
);
const pluginDist = "host.mjs client.js report-shell.html".split(" ").map((f) => `apps/dsh-plugin/dist/${f}`);
requireBuilt(
  pluginDist,
  `apps/dsh-plugin/dist is missing. Run "pnpm --filter '@rivus/dsh-estela...' run build" first.`
);
const dimPluginDist = "host.mjs ui/panel.js report-shell.html".split(" ").map((f) => `apps/dim-plugin/dist/${f}`);
requireBuilt(
  dimPluginDist,
  `apps/dim-plugin/dist is missing. Run "pnpm --filter '@rivus/dim-estela...' run build" first.`
);

const [TIMEOUT_MS, FLUSH_WAIT_MS] = [120_000, 500];
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function withServer(server, use) {
  try {
    return { ...(await use()), peakRss: await server.stop() };
  } catch (error) {
    await server.stop().catch(() => {});
    throw error;
  }
}

async function firstRows(env, expected, warm) {
  const server = await startServer(root, [], env, TIMEOUT_MS);
  return withServer(server, async () => {
    const listed = await server.call("list-sessions", {});
    const firstMs = performance.now() - server.startedAt;
    if (listed.rows.length !== expected) {
      throw new Error(`list-sessions returned ${listed.rows.length} rows, expected ${expected}`);
    }
    if (warm && !/^Claude Code: \d+ sessions from the index$/m.test(server.output().stdout)) {
      throw new Error(`the warm start did not serve rows from the index\n${server.output().stdout}`);
    }
    let idleMs;
    if (!warm) {
      const deadline = performance.now() + TIMEOUT_MS;
      let { pending, revision } = listed;
      while (pending > 0 && performance.now() < deadline) {
        await delay(100);
        ({ pending, revision } = await server.call("list-sessions", { since: revision }));
      }
      idleMs = pending === 0 ? performance.now() - server.startedAt : undefined;
      await delay(FLUSH_WAIT_MS);
    }
    return { firstMs, idleMs };
  });
}

async function largeSession(dir, env) {
  const gen = join(root, "packages/server/test/support/large-session.ts");
  const raw = execFileSync(process.execPath, [gen, join(dir, "large"), String(LARGE_SESSION_BYTES)], {
    encoding: "utf8"
  });
  const session = JSON.parse(raw);
  const server = await startServer(root, [session.path], env, TIMEOUT_MS);
  const measured = await withServer(server, async () => {
    const view = await server.call("get-trace-view", { traceId: server.traceId });
    if (!view.trace.events.length) {
      throw new Error("get-trace-view returned no events for the large session");
    }
    return { viewMs: performance.now() - server.startedAt };
  });
  return { bytes: session.bytes, ...measured };
}

const formats = {
  ms: (v) => `${(v / 1000).toFixed(2)} s`,
  bytes: (v) => (v >= 2e6 ? `${(v / 1e6).toFixed(1)} MB` : `${(v / 1e3).toFixed(1)} kB`)
};

const dir = mkdtempSync(join(tmpdir(), "estela-budgets-"));
let failed = false;
try {
  const home = join(dir, "home");
  const synthetic = writeSyntheticHome(home, SESSIONS_PER_AGENT);
  const expected = Object.values(synthetic.sessions).reduce((s, n) => s + n, 0);
  const env = { HOME: home, XDG_CACHE_HOME: join(dir, "cache") };
  const cold = await firstRows(env, expected, false);
  const warm = await firstRows(env, expected, true);
  const large = await largeSession(dir, { HOME: join(dir, "empty-home"), XDG_CACHE_HOME: join(dir, "cache-large") });
  const measured = {
    "first-rows-cold": cold.firstMs,
    "first-rows-warm": warm.firstMs,
    "all-summaries-cold": cold.idleMs,
    "large-session-view": large.viewMs,
    "large-session-rss": large.peakRss,
    ...measureSizes(root, dir)
  };
  const results = BUDGETS.map((budget) => ({ budget, value: measured[budget.id] }));
  failed = results.some(({ budget, value }) => budget.enforced && !(value !== undefined && value <= budget.limit));
  const rows = results.map(({ budget: b, value }) => {
    const fmt = formats[b.unit];
    const status = value !== undefined && value <= b.limit ? "ok" : b.enforced ? "**over budget**" : "over (reported)";
    const lim = `${fmt(b.limit)}${b.enforced ? "" : " (reported)"}`;
    return `| ${b.label} | ${value === undefined ? "not reached" : fmt(value)} | ${lim} | ${status} |`;
  });
  const intro = `Synthetic home: ${expected} sessions, ${(synthetic.bytes / 1e6).toFixed(0)} MB; large session: ${(large.bytes / 1e6).toFixed(0)} MB. Budgets: scripts/budgets/budgets.mjs.`;
  const report = `${intro}\n\n| Metric | Measured | Budget | Status |\n|---|---|---|---|\n${rows.join("\n")}\n`;
  process.stdout.write(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Performance and size budgets\n\n${report}\n`);
  }
} finally {
  if (process.env.ESTELA_BUDGETS_KEEP === "1") {
    process.stdout.write(`Kept ${dir}\n`);
  } else {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (failed) {
  process.stderr.write("check-budgets: an enforced budget is exceeded; see scripts/budgets/budgets.mjs.\n");
}
process.exitCode = failed ? 1 : 0;
