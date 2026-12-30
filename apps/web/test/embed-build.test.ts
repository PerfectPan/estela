// @vitest-environment happy-dom
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import * as z from "zod/mini";
import { splitStylesheet, splitTopLevelRules } from "../src/embed/stylesheet.ts";

const schema = z.object({
  defineEstelaWorkspace: z.function({ input: [], output: z.void() }),
  ESTELA_WORKSPACE_TAG: z.string()
});
let [outDir, code] = ["", ""];

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), "estela-embed-build-"));
  const configFile = join(dirname(dirname(fileURLToPath(import.meta.url))), "vite.config.ts");
  await build({ configFile, mode: "embed", logLevel: "silent", build: { outDir } });
  code = await readFile(join(outDir, "index.js"), "utf8");
}, 60_000);
afterEach(() => {
  document.body.innerHTML = "";
  document.querySelectorAll("style[data-estela-shared]").forEach((s) => s.remove());
});
afterAll(async () => {
  if (outDir) {
    await rm(outDir, { recursive: true, force: true });
  }
});

describe("embed build artifact", () => {
  it("omits DevFrame, standalone nav, @font-face, and process.env, and splits/ref-counts styles", async () => {
    expect(code).not.toMatch(/devframe|@font-face/i);
    expect(code).not.toMatch(/#\/compare\/|Compare sessions|对比会话|onThisMachine|session-picker|session-search/);
    expect(code).not.toContain("process.env");

    const css = z.parse(z.string(), JSON.parse(`"${/"(\/\*! tailwindcss(?:[^"\\]|\\.)*)"/.exec(code)![1]}"`));
    const allRules = splitTopLevelRules(css);
    const split = splitStylesheet(css);
    const propRules = splitTopLevelRules(split.documentCss);
    expect([allRules.join("") === css, split.propertyCount > 0, split.shadowCss.includes("@property")]).toEqual([
      true,
      true,
      false
    ]);
    expect(propRules.every((r) => r.trimStart().startsWith("@property ") && r.trimEnd().endsWith("}"))).toBe(true);
    expect([...propRules, ...splitTopLevelRules(split.shadowCss)].toSorted()).toEqual(allRules.toSorted());

    const url = `data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`;
    const mod = z.parse(schema, await import(/* @vite-ignore */ url));
    mod.defineEstelaWorkspace();
    const a = document.createElement(mod.ESTELA_WORKSPACE_TAG);
    const b = document.createElement(mod.ESTELA_WORKSPACE_TAG);
    document.body.append(a, b);
    const sh = () => document.querySelectorAll("style[data-estela-shared]");
    expect([
      sh().length,
      sh()[0]?.textContent === split.documentCss,
      a.shadowRoot?.querySelector("style")?.textContent === split.shadowCss
    ]).toEqual([1, true, true]);
    a.remove();
    expect(sh()).toHaveLength(1);
    b.remove();
    expect(sh()).toHaveLength(0);
  });
});
