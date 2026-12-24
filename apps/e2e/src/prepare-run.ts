import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { x } from "tinyexec";
import * as z from "zod/mini";

export const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
export type Run = {
  root: string;
  fakeBin: string;
  node: string;
  tarball: string;
  tarballBytes: number;
  files: string[];
  installDir: string;
  bin: string;
  registry: string;
};

const OPENER = '#!/bin/sh\nprintf \'%s\\n\' "$1" >> "$ESTELA_SMOKE_OPEN_LOG"\n';
const packOut = z.object({ filename: z.string(), files: z.array(z.object({ path: z.string() })) });
const pkgBin = z.object({ bin: z.object({ estela: z.string() }) });

async function sh(cmd: string, args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const r = await x(cmd, args, { nodeOptions: { cwd, env }, nodePath: false, throwOnError: false });
  if (r.exitCode !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} exited ${r.exitCode}:\n${r.stdout.slice(-4000)}${r.stderr.slice(-4000)}`);
  }
  return r.stdout;
}

export async function prepareRun<T>(name: string, keepVar: string, extra: (root: string) => Promise<T>) {
  const root = await mkdtemp(join(tmpdir(), `estela-${name}-`));
  const cleanup = async () => {
    if (process.env[keepVar] !== "1") {
      await rm(root, { recursive: true, force: true });
    }
  };
  try {
    await sh("pnpm", ["--filter", "@rivus/estela...", "run", "build"], repo, {
      ...process.env,
      NODE_ENV: "production"
    });
    const rawPack = await sh("pnpm", ["pack", "--json", "--pack-destination", root], join(repo, "apps/cli"));
    const packed = z.parse(packOut, JSON.parse(rawPack));
    const { size: tarballBytes } = await stat(packed.filename);
    const installDir = join(root, "install");
    await mkdir(installDir, { recursive: true });
    await writeFile(join(installDir, "package.json"), '{"name":"estela-smoke","private":true}\n');
    const registry = (await sh("pnpm", ["config", "get", "registry"], repo)).trim();
    await sh(
      "npm",
      ["install", "--no-audit", "--no-fund", "--no-package-lock", "--registry", registry, packed.filename],
      installDir
    );
    const pkgDir = join(installDir, "node_modules/@rivus/estela");
    const manifest = z.parse(pkgBin, JSON.parse(await readFile(join(pkgDir, "package.json"), "utf8")));
    const bin =
      process.platform === "win32" ? join(pkgDir, manifest.bin.estela) : join(installDir, "node_modules/.bin/estela");
    const fakeBin = join(root, "fake-bin");
    await mkdir(fakeBin, { recursive: true });
    for (const opener of ["open", "xdg-open"]) {
      await writeFile(join(fakeBin, opener), OPENER);
      await chmod(join(fakeBin, opener), 0o755);
    }
    const node = process.env.ESTELA_SMOKE_NODE ?? process.execPath;
    const ver = (await x(node, ["--version"], { throwOnError: true })).stdout.trim();
    process.stdout.write(`node: ${ver} (${node}), tarball: ${packed.filename} (${tarballBytes}B)\n`);
    const files = packed.files.map((f) => f.path).toSorted();
    const base: Run = { root, fakeBin, node, tarball: packed.filename, tarballBytes, files, installDir, bin, registry };
    return { context: { ...base, ...(await extra(root)) }, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
