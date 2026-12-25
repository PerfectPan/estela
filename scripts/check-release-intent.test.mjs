import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { bumpsOf, requiredPackages } from "./check-release-intent.mjs";

const SCRIPT = fileURLToPath(new URL("./check-release-intent.mjs", import.meta.url));
const INTERFACE = "docs/reference/public-interface.md";
const BASE = `# Public interface\n\n## Covered\n\n### Command line\n\n| Command |\n|---|\n| \`estela\` |\n\n### dsh plugin (\`@rivus/dsh-estela\`)\n\nInstall with \`dsh plugin add @rivus/dsh-estela\`.\n\n\`\`\`sh\n# fenced comment\ndsh plugin remove @rivus/dsh-estela\n\`\`\`\n\n#### Environment\n\n\`ESTELA_REDACT=0\`.\n\n## Experimental\n\n- OTLP export.\n`;

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "t@e.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "t@e.com"
    }
  }).trim();
}

function repoOf(initial = BASE) {
  const repo = mkdtempSync(join(tmpdir(), "estela-release-intent-"));
  dirs.push(repo);
  git(repo, "init", "-b", "main");
  const write = (rel, content) => {
    const full = join(repo, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  };
  if (initial) {
    write(INTERFACE, initial);
  } else {
    write("README.md", "# Init\n");
  }
  git(repo, "add", ".");
  git(repo, "commit", "-m", "base");
  const base = git(repo, "rev-parse", "HEAD");
  return {
    repo,
    base,
    commit(files) {
      for (const [rel, content] of Object.entries(files)) {
        write(rel, content);
      }
      git(repo, "add", ".");
      git(repo, "commit", "-m", "change");
    },
    run: () => spawnSync(process.execPath, [SCRIPT, base], { cwd: repo, encoding: "utf8" })
  };
}

describe("check-release-intent.mjs", () => {
  it("routes CLI-only, plugin-only, and dual changes to matching release changesets", () => {
    const pluginOnly = repoOf();
    pluginOnly.commit({
      [INTERFACE]: BASE.replace("dsh plugin add @rivus/dsh-estela", "dsh plugin add @rivus/dsh-estela (0.2)")
    });
    assert.equal(pluginOnly.run().status, 1);
    pluginOnly.commit({ ".changeset/cli.md": '---\n"@rivus/estela": patch\n---\n\nx\n' });
    assert.equal(pluginOnly.run().status, 1);
    pluginOnly.commit({ ".changeset/none.md": '---\n"@rivus/dsh-estela": none\n---\n\nx\n' });
    assert.equal(pluginOnly.run().status, 1);
    pluginOnly.commit({ ".changeset/plug.md": '---\n"@rivus/dsh-estela": "patch" # ok\n---\n\nx\n' });
    assert.equal(pluginOnly.run().status, 0);

    const both = repoOf();
    both.commit({
      [INTERFACE]: BASE.replace("OTLP export.", "OTLP v2.").replace("ESTELA_REDACT=0", "ESTELA_REDACT=1"),
      ".changeset/both.md": '---\n"@rivus/estela": patch\n"@rivus/dsh-estela": minor\n---\n\nboth\n'
    });
    assert.equal(both.run().status, 0);

    assert.equal(bumpsOf('---\n---\n\n"@rivus/dsh-estela": patch\n---\n').size, 0);
    assert.equal(bumpsOf('---\n"@rivus/estela": "patch" # cli\n---\n').get("@rivus/estela"), "patch");
  });

  it("handles section boundaries, fenced comments, blank separators, delete/rename, and fresh add", () => {
    // Fenced `#` comment stays inside plugin section; Experimental stays in CLI section.
    assert.deepEqual(requiredPackages(BASE, BASE, "@@ -16,1 +16,1 @@\n"), ["@rivus/dsh-estela"]);
    const expLine = BASE.split("\n").findIndex((line) => line.startsWith("- OTLP")) + 1;
    assert.deepEqual(requiredPackages(BASE, BASE, `@@ -${expLine},1 +${expLine},1 @@\n`), ["@rivus/estela"]);

    // Deleting the entire plugin section requires only @rivus/dsh-estela.
    const removed = repoOf();
    const start = BASE.indexOf("### dsh plugin");
    const end = BASE.indexOf("## Experimental");
    removed.commit({
      [INTERFACE]: `${BASE.slice(0, start)}${BASE.slice(end)}`,
      ".changeset/rm.md": '---\n"@rivus/dsh-estela": minor\n---\n\nrm\n'
    });
    assert.equal(removed.run().status, 0);

    // Whole-file rename requires both packages; fresh add emits zero git stderr.
    const renamed = repoOf();
    git(renamed.repo, "mv", INTERFACE, "docs/reference/moved.md");
    git(renamed.repo, "commit", "-m", "mv");
    assert.equal(renamed.run().status, 1);
    renamed.commit({ ".changeset/mv.md": '---\n"@rivus/estela": minor\n"@rivus/dsh-estela": minor\n---\n\nmv\n' });
    assert.equal(renamed.run().status, 0);

    const added = repoOf("");
    added.commit({
      [INTERFACE]: BASE,
      ".changeset/add.md": '---\n"@rivus/estela": minor\n"@rivus/dsh-estela": minor\n---\n\nadd\n'
    });
    const res = added.run();
    assert.equal(res.status, 0);
    assert.equal(res.stderr, "");
  });
});
