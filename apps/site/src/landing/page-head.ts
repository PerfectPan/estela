import { dictionaryOf } from "@/i18n/locale.ts";
import { socialHead } from "@/lib/seo.ts";

export function pageHead() {
  const t = dictionaryOf("en");
  return socialHead({
    type: "website",
    title: t.meta.title,
    description: t.meta.description,
    canonicalPath: "/",
    imageAlt: t.hero.scene.label
  });
}
