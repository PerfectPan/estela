import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFromSource } from "fumadocs-core/search/server";
import * as z from "zod/mini";
import { source } from "./source.ts";

const searchDir = join(process.cwd(), "dist/.search");
const i18nExportSchema = z.object({ type: z.literal("i18n"), data: z.record(z.string(), z.unknown()) });
let pending: Promise<void> | undefined;

export function writeSearchIndexes(): Promise<void> {
  return (pending ??= (async () => {
    try {
      const raw = await createFromSource(source, { localeMap: { en: {}, "zh-CN": {} } }).export();
      const parsed = z.safeParse(i18nExportSchema, raw);
      if (!parsed.success) {
        const i = parsed.error.issues[0];
        throw new Error(
          `expected per-language search export (${i ? `${i.path.join(".") || "value"}: ${i.message}` : "invalid input"})`
        );
      }
      mkdirSync(searchDir, { recursive: true });
      for (const lang of ["en", "zh-CN"] as const) {
        const index = parsed.data.data[lang];
        if (index === undefined) {
          throw new Error(`missing search index for ${lang}`);
        }
        writeFileSync(join(searchDir, `search.${lang}.json`), JSON.stringify(index));
      }
    } catch (error) {
      console.error("writeSearchIndexes failed", error);
      throw error;
    }
  })());
}
