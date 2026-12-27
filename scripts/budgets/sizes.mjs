import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const tarballBytes = (cwd, outDir) => {
  const out = execFileSync("pnpm", ["pack", "--json", "--pack-destination", outDir], { cwd, encoding: "utf8" });
  return statSync(JSON.parse(out).filename).size;
};

export function measureSizes(root, outDir) {
  const [cliDir, pluginDir, dimDir] = [
    join(root, "apps/cli"),
    join(root, "apps/dsh-plugin"),
    join(root, "apps/dim-plugin")
  ];
  const assets = join(cliDir, "dist/web/assets");
  let [raw, gzip] = [0, 0];
  for (const name of readdirSync(assets)) {
    if (/\.(?:js|css)$/.test(name)) {
      const buf = readFileSync(join(assets, name));
      raw += buf.length;
      gzip += gzipSync(buf).length;
    }
  }
  const dshClient = readFileSync(join(pluginDir, "dist/client.js"));
  const dshShell = readFileSync(join(pluginDir, "dist/report-shell.html"));
  const dimUi = readFileSync(join(dimDir, "dist/ui/panel.js"));
  const dimShell = readFileSync(join(dimDir, "dist/report-shell.html"));
  return {
    "web-raw": raw,
    "web-gzip": gzip,
    "cli-mjs": statSync(join(cliDir, "dist/cli.mjs")).size,
    tarball: tarballBytes(cliDir, outDir),
    "dsh-client-raw": dshClient.length,
    "dsh-client-gzip": gzipSync(dshClient).length,
    "dsh-report-shell-raw": dshShell.length,
    "dsh-report-shell-gzip": gzipSync(dshShell).length,
    "dsh-host": statSync(join(pluginDir, "dist/host.mjs")).size,
    "dsh-tarball": tarballBytes(pluginDir, outDir),
    "dim-ui-raw": dimUi.length,
    "dim-ui-gzip": gzipSync(dimUi).length,
    "dim-report-shell-raw": dimShell.length,
    "dim-report-shell-gzip": gzipSync(dimShell).length,
    "dim-host": statSync(join(dimDir, "dist/host.mjs")).size,
    "dim-tarball": tarballBytes(dimDir, outDir)
  };
}
