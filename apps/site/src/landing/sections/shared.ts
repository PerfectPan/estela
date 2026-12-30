import type { Dictionary } from "@/i18n/dictionary.en.ts";
import type { Locale } from "@/i18n/locale.ts";

export const WRAP = "mx-auto max-w-[1240px] px-5 py-14 md:px-8 md:py-20";
export const SPLIT = "grid gap-10 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-16";
export const SHADOW = "shadow-[0_40px_120px_-40px_color-mix(in_srgb,var(--kind-request)_35%,transparent)]";

export type SectionProps = {
  t: Dictionary;
  sectionId?: string;
  headingId: string;
  active?: boolean;
  locale?: Locale;
};
