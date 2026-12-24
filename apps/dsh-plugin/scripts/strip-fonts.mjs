import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import solid from "vite-plugin-solid";
import { build } from "vite-plus";

const FONTSOURCE_IMPORT = /^\s*@import\s+["']@fontsource\/[^"']+["']\s*;\s*$/gm;

export const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
export const webSrc = fileURLToPath(new URL("../../web/src", import.meta.url));

/** Strips `@fontsource/*` imports from `apps/web/src/styles.css` so plugin builds ship no webfonts. */
function stripEmbedFonts() {
  return {
    name: "estela-dsh-embed-no-fonts",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?", 1)[0]?.replaceAll("\\", "/");
      return file?.endsWith("/styles.css") ? code.replace(FONTSOURCE_IMPORT, "") : undefined;
    }
  };
}

export function isDirectEntry(metaUrl) {
  const invoked = process.argv[1];
  return Boolean(invoked) && realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(invoked));
}

export async function runWebBuild(label, buildOpts, rolldownOpts) {
  const result = await build({
    configFile: false,
    root: webSrc,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [stripEmbedFonts(), solid(), tailwindcss()],
    resolve: { alias: { "@": webSrc } },
    build: {
      write: false,
      emptyOutDir: false,
      minify: true,
      ...buildOpts,
      rolldownOptions: {
        checks: { bundlerTimings: false },
        onwarn(warning) {
          throw new Error(`${label}: ${warning.message}`);
        },
        ...rolldownOpts
      }
    }
  });
  return (Array.isArray(result) ? result : [result]).flatMap((entry) => ("output" in entry ? entry.output : []));
}
