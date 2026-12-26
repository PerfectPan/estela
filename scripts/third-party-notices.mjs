import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const z = createRequire(new URL("../apps/cli/package.json", import.meta.url))("zod/mini");
const DEFAULT_WEB = fileURLToPath(new URL("../apps/web", import.meta.url));
const DEFAULT_SOURCE = fileURLToPath(new URL("../third-party-notices.md", import.meta.url));
const LICENSE_FILE = /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/i;
const NODE_MODULES = `${sep}node_modules${sep}`;

const [s, os] = [z.string(), z.optional(z.string())];
const m = z.optional(z.record(s, s));
const pkgManifest = z.object({
  name: os,
  version: os,
  license: z.unknown(),
  dependencies: m,
  optionalDependencies: m,
  bundledVersions: m
});

function readManifest(dir) {
  const parsed = z.safeParse(pkgManifest, JSON.parse(readFileSync(join(dir, "package.json"), "utf8")));
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new Error(`third-party-notices: ${join(dir, "package.json")}: ${i?.path.join(".")}: ${i?.message}`);
  }
  return parsed.data;
}

const ownLicense = (text) => text.split(/^#+ Licenses of bundled dependencies/m)[0].trim();

function noticeOf(dir) {
  const pkg = readManifest(dir);
  const texts = readdirSync(dir)
    .filter((n) => LICENSE_FILE.test(n))
    .toSorted()
    .map((n) => ownLicense(readFileSync(join(dir, n), "utf8")));
  return {
    name: pkg.name ?? dir,
    version: pkg.version ?? "",
    license: z.safeParse(s, pkg.license).data ?? "see package",
    texts
  };
}

function bundledNoticeOf(coreDir, name) {
  const core = readManifest(coreDir);
  const version = core.bundledVersions?.[name];
  const section = readFileSync(join(coreDir, "LICENSE"), "utf8")
    .split(/^-{10,}$/m)
    .map((p) => p.trim())
    .find((p) => p.startsWith(`## ${name}\n`));
  if (version === undefined || section === undefined) {
    throw new Error(`third-party-notices: ${core.name ?? coreDir} records no bundled ${name}`);
  }
  const lines = section.split("\n");
  const license = lines.find((l) => l.startsWith("License: "))?.slice(9) ?? "see package";
  const text = lines
    .filter((l) => l.startsWith(">"))
    .map((l) => l.replace(/^> ?/, ""))
    .join("\n");
  return { name, version, license, texts: [ownLicense(text)] };
}

function packageRootOf(file) {
  const at = file.lastIndexOf(NODE_MODULES);
  if (at === -1) {
    return undefined;
  }
  const rest = file.slice(at + NODE_MODULES.length).split(sep);
  return join(file.slice(0, at + NODE_MODULES.length), ...rest.slice(0, rest[0]?.startsWith("@") ? 2 : 1));
}

function findPackage(name, dir) {
  for (let at = dir; ; at = dirname(at)) {
    const cand = join(at, "node_modules", name);
    if (existsSync(join(cand, "package.json"))) {
      return realpathSync(cand);
    }
    if (dirname(at) === at) {
      return undefined;
    }
  }
}

function vitePlusCoreOf(root) {
  const vp = findPackage("vite-plus", root);
  const core = vp === undefined ? undefined : findPackage("vite", vp);
  if (core === undefined) {
    throw new Error(`third-party-notices: no vite-plus core resolves from ${root}`);
  }
  return core;
}

function rolldownNotice(core, webRoot) {
  const [notice, pkg] = [bundledNoticeOf(core, "rolldown"), findPackage("rolldown", webRoot)];
  const installed = pkg === undefined ? undefined : readManifest(pkg).version;
  if (pkg === undefined || installed !== notice.version) {
    const got = installed ?? "(not installed)";
    throw new Error(
      `third-party-notices: vite-plus-core bundles rolldown ${notice.version}, but ${webRoot} resolves rolldown ${got}; set its rolldown devDependency to exactly ${notice.version}`
    );
  }
  return { ...notice, texts: [...notice.texts, readFileSync(join(pkg, "THIRD-PARTY-LICENSE"), "utf8").trim()] };
}

function webNotices(root) {
  const found = new Set();
  const visit = (dir) => {
    const pkg = readManifest(dir);
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      const p = findPackage(name, dir);
      if (p && !found.has(p)) {
        found.add(p);
        visit(p);
      }
    }
  };
  visit(root);
  const [tw, core] = [findPackage("tailwindcss", root), vitePlusCoreOf(root)];
  if (tw) {
    found.add(tw);
  }
  found.add(core);
  return [...[...found].map(noticeOf), bundledNoticeOf(core, "vite"), rolldownNotice(core, root)];
}

function render(title, notices) {
  const byId = new Map();
  notices.forEach((n) => {
    if (!n.name.startsWith("@rivus/estela") && n.name !== "@rivus/dsh-estela" && n.name !== "@rivus/dim-estela") {
      byId.set(`${n.name}@${n.version}`, n);
    }
  });
  const list = [...byId.values()].toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version)
  );
  const body = list.flatMap((n) => [
    `--- ${n.name}@${n.version} (${n.license}) ---`,
    "",
    n.texts.length ? n.texts.join("\n\n") : `No license file in the package. package.json declares: ${n.license}.`,
    ""
  ]);
  return [`== ${title} ==`, "", ...body].join("\n");
}

const DEFAULT_INTRO = [
  "dist/cli.mjs and dist/bin.mjs bundle the packages in the first section; rolldown is listed there",
  "for the runtime helpers it writes into them. dist/web/ is built from the packages in the second",
  "section; it may list a package whose code was tree-shaken away.",
  "devframe and @devframes/agentic are installed as dependencies with their own licenses.",
  "The last section covers code adapted into the Estela sources themselves."
];

export function thirdPartyNotices(options = {}) {
  const { webPackage = DEFAULT_WEB, sourceNotices = DEFAULT_SOURCE, packageName = "@rivus/estela" } = options;
  const { bundleLabel = "dist/cli.mjs", webLabel = "dist/web/", intro = DEFAULT_INTRO } = options;
  return {
    name: "third-party-notices",
    generateBundle() {
      const bundled = new Set([...this.getModuleIds()].map(packageRootOf).filter(Boolean));
      const rolldown = rolldownNotice(vitePlusCoreOf(options.packPackage ?? webPackage), webPackage);
      const sections = [
        `Third-party software in ${packageName}`,
        "",
        ...intro,
        "",
        render(bundleLabel, [...[...bundled].map(noticeOf), rolldown]),
        render(webLabel, webNotices(webPackage)),
        "== Adapted source code ==",
        "",
        readFileSync(sourceNotices, "utf8").trim(),
        ""
      ];
      this.emitFile({ type: "asset", fileName: "THIRD-PARTY-NOTICES.txt", source: sections.join("\n") });
    }
  };
}
