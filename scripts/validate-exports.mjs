#!/usr/bin/env node
// Manual acceptance gate (A1/A2): exports fixture sessions to ATIF and validates via Harbor (`uv run`).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const [cli, fixtures] = [join(repo, "apps/cli/bin.mjs"), join(repo, "fixtures/sessions")];
const UV_ARGS = "run --python 3.12 --with harbor --quiet python -m harbor.utils.trajectory_validator".split(" ");
const SESSION_NAME = /^(?:session(?:\.v4)?\.jsonl|session-.*|updates\.jsonl|rollout-.*|opencode\.db)$/;

function sessionFiles(agentRoot, agent, base = "", out = []) {
  for (const name of readdirSync(join(agentRoot, base))) {
    const rel = join(base, name);
    if (statSync(join(agentRoot, rel)).isDirectory()) {
      sessionFiles(agentRoot, agent, rel, out);
    } else if (SESSION_NAME.test(name)) {
      out.push(join(agent, rel));
    }
  }
  return out;
}

const sessions = readdirSync(fixtures)
  .filter((n) => !n.startsWith("."))
  .flatMap((a) => sessionFiles(join(fixtures, a), a));
const work = mkdtempSync(join(tmpdir(), "at-validate-"));
let failed = 0;
try {
  for (const session of sessions) {
    const source = join(fixtures, session) + (session.endsWith("opencode.db") ? "#ses_smoke" : "");
    const out = join(work, `${session.replaceAll("/", "-")}.atif.json`);
    try {
      execFileSync(process.execPath, [cli, "export-atif", source, "--out", out], { stdio: "pipe" });
    } catch (error) {
      const expected = session.includes("/unknown-generation/")
        ? "unknown format generation"
        : ["grok", "pi", "dsh", "gemini-cli"].some((a) => session.startsWith(`${a}/conformance/unknown-type/`))
          ? "No events an ATIF step can come from"
          : undefined;
      const msg = String(error.stderr ?? error.message).split("\n")[0];
      const ok = expected !== undefined && msg.includes(expected);
      failed += ok ? 0 : 1;
      process.stdout.write(`${ok ? "SKIP" : "FAIL"}  ${session}: ${msg}\n`);
      continue;
    }
    try {
      execFileSync("uv", [...UV_ARGS, out], { stdio: "pipe" });
      process.stdout.write(`PASS  ${session}\n`);
    } catch (error) {
      failed += 1;
      process.stdout.write(`FAIL  ${session}\n${String(error.stdout ?? "")}${String(error.stderr ?? "")}\n`);
    }
  }
  const summary = failed === 0 ? "All exports passed" : `${failed} export(s) failed`;
  process.stdout.write(`\n${summary}: Harbor validator ${UV_ARGS.join(" ")}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed === 0 ? 0 : 1);
