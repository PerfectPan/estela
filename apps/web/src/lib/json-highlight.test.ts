import { describe, expect, it } from "vite-plus/test";
import { isJsonBlock, tokenizeJson } from "./json-highlight.ts";

describe("json-highlight", () => {
  it("recognizes valid object/array JSON and rejects plain or bracket-prefixed lines", () => {
    expect(isJsonBlock('{\n  "Path": "~/a.md"\n}')).toBe(true);
    expect(isJsonBlock('[1, true, null, "x"]')).toBe(true);
    expect(isJsonBlock("[request] gpt-5 · finish stop")).toBe(false);
    expect(isJsonBlock("{not json}")).toBe(false);
    expect(isJsonBlock("")).toBe(false);
    expect(isJsonBlock("{}", 1)).toBe(false);
  });

  it("tokenizes keys, values, and punctuation losslessly", () => {
    const src = '{\n  "ok": true,\n  "n": -1.5e2,\n  "s": "a: \\"b\\"",\n  "z": null\n}';
    const tokens = tokenizeJson(src);
    expect(tokens.map((t) => t.text).join("")).toBe(src);
    expect(tokens.filter((t) => t.kind === "key").map((t) => t.text)).toEqual(['"ok"', '"n"', '"s"', '"z"']);
    expect(tokens.filter((t) => t.kind === "boolean").map((t) => t.text)).toEqual(["true"]);
    expect(tokens.filter((t) => t.kind === "number").map((t) => t.text)).toEqual(["-1.5e2"]);
    expect(tokens.filter((t) => t.kind === "string").map((t) => t.text)).toEqual(['"a: \\"b\\""']);
    expect(tokens.filter((t) => t.kind === "null").map((t) => t.text)).toEqual(["null"]);
  });
});
