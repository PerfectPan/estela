#!/usr/bin/env node
// Enforces @rivus/* dependency direction against the Layers table in AGENTS.md.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const [K, C, KIT, S, W] = [
  "@rivus/estela-kernel",
  "@rivus/estela-core",
  "@rivus/agent-kit",
  "@rivus/estela-server",
  "@rivus/estela-web"
];
const ALLOW = {
  "@rivus/estela": [KIT, S, W, C, K],
  "@rivus/dsh-estela": [S, W, KIT, C, K],
  "@rivus/dim-estela": [S, W, KIT, C, K],
  [S]: [KIT, C, K],
  [W]: [KIT, C, K],
  "@rivus/estela-e2e": [],
  "@rivus/estela-site": ["@rivus/estela"],
  [C]: [KIT, K],
  [K]: [KIT]
};
if (process.argv.includes("--help") || process.argv.includes("-h")) {
  process.stdout.write(
    "Usage:\n  node scripts/check-layers.mjs [--help]\n\nChecks workspace @rivus/* dependencies against the AGENTS.md Layers table.\n"
  );
  process.exit(0);
}
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const raw = execFileSync("pnpm", ["ls", "-r", "--depth", "-1", "--json"], {
  cwd: root,
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024
});
const projects = JSON.parse(raw)
  .map((pkg) => relative(root, pkg.path))
  .filter(Boolean)
  .toSorted();
const violations = [];
for (const project of projects) {
  const m = JSON.parse(readFileSync(join(root, project, "package.json"), "utf8"));
  if (m.name === "@rivus/estela-e2e" && Object.keys(m.dependencies ?? {}).length > 0) {
    violations.push(`check-layers: ${m.name} has runtime dependencies; it may only use devDependencies (test tooling)`);
  }
  if (!Object.hasOwn(ALLOW, m.name)) {
    violations.push(`check-layers: ${m.name} has no allow-list entry`);
  }
  const allowed = new Set(Object.hasOwn(ALLOW, m.name) ? ALLOW[m.name] : []);
  for (const field of FIELDS) {
    for (const name of Object.keys(m[field] ?? {})) {
      if (name.startsWith("@rivus/") && !allowed.has(name)) {
        violations.push(
          `check-layers: ${m.name} depends on ${name} (${field}), which the AGENTS.md Layers table does not allow`
        );
      }
    }
  }
}
if (violations.length) {
  violations.forEach((line) => console.error(line));
  process.exit(1);
}
console.log(`check-layers: ok (${projects.length} projects)`);
