#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const siteRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const [srcDir, outDir] = [join(siteRoot, "dist/.search"), join(siteRoot, "dist/client/api")];
mkdirSync(outDir, { recursive: true });
for (const lang of ["en", "zh-CN"]) {
  const [src, dst] = [join(srcDir, `search.${lang}.json`), join(outDir, `search.${lang}.json`)];
  if (!existsSync(src)) {
    throw new Error(`missing search index at ${src}`);
  }
  copyFileSync(src, dst);
  console.log(`search index ${dst}`);
}
