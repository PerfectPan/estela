import { expect, it } from "vite-plus/test";
import { browserEn } from "../src/i18n/browser.en.ts";
import { browserZhCN } from "../src/i18n/browser.zh-CN.ts";
import { comparisonEn } from "../src/i18n/comparison.en.ts";
import { comparisonZhCN } from "../src/i18n/comparison.zh-CN.ts";
import { en } from "../src/i18n/dictionary.en.ts";
import { zhCN } from "../src/i18n/dictionary.zh-CN.ts";

type Nested = { [key: string]: string | Nested };
function flat(value: Nested, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out.set(path, v);
    } else {
      flat(v, path).forEach((text, nested) => out.set(nested, text));
    }
  }
  return out;
}
const vars = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!).toSorted();

it("uses identical keys and placeholders in en and zh-CN", () => {
  const [e, c] = [
    flat({ ...en, browser: browserEn, comparison: comparisonEn }),
    flat({ ...zhCN, browser: browserZhCN, comparison: comparisonZhCN })
  ];
  expect([...c.keys()].toSorted()).toEqual([...e.keys()].toSorted());
  for (const [k, text] of e) {
    expect({ k, v: vars(c.get(k)!) }).toEqual({ k, v: vars(text) });
  }
});
