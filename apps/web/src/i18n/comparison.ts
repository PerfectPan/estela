import { resolveTemplate, translator } from "@solid-primitives/i18n";
import { comparisonEn } from "./comparison.en.ts";
import { comparisonZhCN } from "./comparison.zh-CN.ts";
import { locale } from "./locale.ts";

export const comparisonText = translator(() => (locale() === "en" ? comparisonEn : comparisonZhCN), resolveTemplate);
