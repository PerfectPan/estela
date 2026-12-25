#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseChangesetFile } from "@changesets/parse";

const INTERFACE = "docs/reference/public-interface.md";
const [CLI_PKG, PLUGIN_PKG] = ["@rivus/estela", "@rivus/dsh-estela"];
const PLUGIN_HEADING = "dsh plugin (`@rivus/dsh-estela`)";
const RELEASE = new Set(["patch", "minor", "major"]);
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const [HEADING, FENCE] = [/^(#{1,6})\s+(.+?)\s*#*$/, /^(`{3,}|~{3,})/];
const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8" });

export function bumpsOf(content) {
  const bumps = new Map();
  try {
    parseChangesetFile(content).releases.forEach((r) => bumps.set(r.name, r.type));
  } catch {
    // invalid frontmatter
  }
  return bumps;
}

function lineOwners(text) {
  const [lines, owners] = [text.split(/\r?\n/), [CLI_PKG]];
  let fenceChar;
  let fenceLen = 0;
  let pluginLevel;
  for (const line of lines) {
    const trimmed = line.trimStart();
    const fence = FENCE.exec(trimmed);
    if (fence) {
      const m = fence[1];
      if (!fenceChar) {
        [fenceChar, fenceLen] = [m[0], m.length];
      } else if (m[0] === fenceChar && m.length >= fenceLen && !trimmed.slice(m.length).trim()) {
        [fenceChar, fenceLen] = [undefined, 0];
      }
    } else if (!fenceChar) {
      const h = HEADING.exec(line);
      if (h) {
        const [level, title] = [h[1].length, h[2].trim()];
        if (pluginLevel !== undefined && level <= pluginLevel) {
          pluginLevel = title === PLUGIN_HEADING ? level : undefined;
        } else if (pluginLevel === undefined && title === PLUGIN_HEADING) {
          pluginLevel = level;
        }
      }
    }
    owners.push(pluginLevel !== undefined ? PLUGIN_PKG : CLI_PKG);
  }
  return { lines, owners };
}

export function requiredPackages(oldText, newText, diffText) {
  const [oldDoc, newDoc, required] = [lineOwners(oldText), lineOwners(newText), new Set()];
  for (const line of diffText.split(/\r?\n/)) {
    const m = HUNK.exec(line);
    if (!m) {
      continue;
    }
    const [hunkNonBlank, hunkAny] = [new Set(), new Set()];
    const collect = (doc, start, count) => {
      for (let ln = start; ln < start + count; ln++) {
        const owner = doc.owners[ln] ?? CLI_PKG;
        hunkAny.add(owner);
        if ((doc.lines[ln - 1] ?? "").trim()) {
          hunkNonBlank.add(owner);
        }
      }
    };
    const [oc, nc] = [m.at(2), m.at(4)];
    collect(oldDoc, Number(m[1]), oc === undefined ? 1 : Number(oc));
    collect(newDoc, Number(m[3]), nc === undefined ? 1 : Number(nc));
    (hunkNonBlank.size ? hunkNonBlank : hunkAny).forEach((pkg) => required.add(pkg));
  }
  if (!required.size) {
    required.add(CLI_PKG);
  }
  return [CLI_PKG, PLUGIN_PKG].filter((pkg) => required.has(pkg));
}

function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const root = git(["rev-parse", "--show-toplevel"], cwd).trim();
  const base = argv[0] ?? git(["merge-base", "origin/main", "HEAD"], root).trim();
  const statusLine = git(["diff", "--name-status", "--no-renames", base, "HEAD", "--", INTERFACE], root).trim();
  if (!statusLine) {
    console.log(`release intent: ${INTERFACE} unchanged`);
    return 0;
  }
  const status = statusLine[0];
  const oldText = status === "A" ? "" : git(["show", `${base}:${INTERFACE}`], root);
  const newText = status === "D" ? "" : git(["show", `HEAD:${INTERFACE}`], root);
  const diffText = git(["diff", "--no-renames", "--unified=0", base, "HEAD", "--", INTERFACE], root);
  const needed = requiredPackages(oldText, newText, diffText);
  const changed = git(["diff", "--name-only", "--diff-filter=ACMR", base, "HEAD"], root).trim().split("\n");
  const releasedBy = new Map();
  for (const path of changed.filter((p) => /^\.changeset\/[^/]+\.md$/.test(p) && p !== ".changeset/README.md")) {
    const bumps = bumpsOf(readFileSync(join(root, path), "utf8"));
    needed.forEach((pkg) => {
      if (RELEASE.has(bumps.get(pkg))) {
        releasedBy.set(pkg, [...(releasedBy.get(pkg) ?? []), path]);
      }
    });
  }
  const missing = needed.filter((pkg) => !releasedBy.has(pkg));
  if (missing.length) {
    const msg = `release intent: ${INTERFACE} changed, but no changeset in this change releases ${missing.join(", ")} (patch, minor, or major).`;
    console.error(`${msg}\nAdd one with \`pnpm exec changeset\`; see CONTRIBUTING.md#release-intent for the level.`);
    return 1;
  }
  console.log(
    `release intent: ${INTERFACE} changed; released by ${needed.map((p) => `${p} (${releasedBy.get(p).join(", ")})`).join("; ")}`
  );
  return 0;
}

const canonical = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
if (process.argv[1] && canonical(process.argv[1]) === canonical(fileURLToPath(import.meta.url))) {
  process.exit(main());
}
