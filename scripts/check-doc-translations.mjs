#!/usr/bin/env node
// Checks Chinese reading copies against English sources (`--write <path>...` stamps matching copies).
import process from "node:process";
import { runDocTranslations } from "../packages/kernel/node_modules/@perfectpan/lint-config/doc-translations.js";

process.exitCode = runDocTranslations({
  sources: ["README.md", "docs/guide/*.md", "docs/reference/*.md", "docs/architecture/*.md", "docs/development/*.md"],
  translations: ["README.zh-CN.md", "docs/**/*.zh-CN.md"],
  translationOf: (path) => path.replace(/\.md$/, ".zh-CN.md"),
  header: (path) => `> 中文阅读版。以英文原文 ${path} 为准。`,
  stamp: true
});
