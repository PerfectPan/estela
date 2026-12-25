import type { LocaleSnapshot } from "@deepseek-ai/dsh-client-locale/client";
import type { ThemeSnapshot } from "@deepseek-ai/dsh-client-ui-theme/client";
import type { AppearanceContext } from "./types.ts";

export interface AppearanceTarget {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  readonly style?: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
}

/** Maps dsh `--dsw-*`/`--ds-*` vars onto `--estela-host-*` vars (tuple: `[estelaVar, dshVars, colorMixPct?]`). */
const HOST_TOKENS: readonly (readonly [string, readonly string[], number?])[] = [
  ["--estela-host-bg", ["--dsw-alias-bg-base"]],
  ["--estela-host-secondary", ["--dsw-specific-sidebar-fill", "--dsw-alias-bg-layer-1"]],
  ["--estela-host-muted", ["--dsw-alias-card-fill-hover", "--dsw-alias-bg-module-platform", "--dsw-alias-bg-layer-2"]],
  ["--estela-host-accent", ["--dsw-alias-interactive-bg-hover"]],
  ["--estela-host-border", ["--dsw-alias-border-l2", "--dsw-alias-border-l1"]],
  ["--estela-host-input", ["--dsw-alias-border-l3", "--dsw-alias-border-l2"]],
  ["--estela-host-fg", ["--dsw-alias-label-primary"]],
  ["--estela-host-muted-fg", ["--dsw-alias-label-secondary"]],
  ["--estela-host-subtle-fg", ["--dsw-alias-label-tertiary"]],
  ["--estela-host-destructive", ["--dsw-alias-state-error-primary"]],
  ["--estela-host-link", ["--dsw-alias-link"]],
  ["--estela-host-ring", ["--dsw-alias-link"]],
  ["--estela-host-selection", ["--dsw-alias-link"], 10],
  ["--estela-host-selection-ring", ["--dsw-alias-link"], 45],
  ["--estela-host-font-sans", ["--dsw-font-family"]],
  ["--estela-host-font-mono", ["--ds-font-family-code"]],
  ["--estela-host-radius", ["--dsw-radius-sm"]]
];

/** @internal */
export const resolveEstelaTheme = (snapshot: Pick<ThemeSnapshot, "active">): "light" | "dark" =>
  snapshot.active.colorScheme === "light" ? "light" : "dark";

/** @internal */
export const resolveEstelaLocale = (snapshot: Pick<LocaleSnapshot, "active">): "en" | "zh-CN" =>
  snapshot.active.toLowerCase().startsWith("zh") ? "zh-CN" : "en";

const nestedVar = (names: readonly string[]): string =>
  names.reduceRight((fallback, name) => (fallback ? `var(${name}, ${fallback})` : `var(${name})`), "");

/** @internal */
export function resolveHostTokens(snapshot: Pick<ThemeSnapshot, "active">): Record<string, string> {
  const overrides = snapshot.active.tokens;
  const resolved: Record<string, string> = {};
  for (const [estelaVar, dshVars, mixPct] of HOST_TOKENS) {
    const raw = dshVars.map((v) => overrides[v]?.trim()).find(Boolean) ?? nestedVar(dshVars);
    resolved[estelaVar] = mixPct === undefined ? raw : `color-mix(in srgb, ${raw} ${mixPct}%, transparent)`;
  }
  return resolved;
}

const writeAttr = (target: AppearanceTarget, name: string, value: string): void => {
  if (target.getAttribute(name) !== value) {
    target.setAttribute(name, value);
  }
};

/** Syncs dsh's theme, live design tokens, and locale onto `<estela-workspace>` without touching `<html>`. */
export function bindAppearance(ctx: AppearanceContext, target: AppearanceTarget): () => void {
  const syncTheme = (snapshot: ThemeSnapshot): void => {
    writeAttr(target, "data-theme", resolveEstelaTheme(snapshot));
    if (target.style) {
      for (const [name, value] of Object.entries(resolveHostTokens(snapshot))) {
        target.style.setProperty(name, value);
      }
    }
  };
  syncTheme(ctx.theme.getTheme());
  writeAttr(target, "lang", resolveEstelaLocale(ctx.locale.getLocale()));
  return ctx.effect(() => {
    const stopTheme = ctx.on("theme/change", syncTheme);
    const stopLocale = ctx.on("locale/change", (s) => writeAttr(target, "lang", resolveEstelaLocale(s)));
    return () => {
      stopTheme();
      stopLocale();
      for (const [estelaVar] of HOST_TOKENS) {
        target.style?.removeProperty(estelaVar);
      }
    };
  }, "estela: appearance");
}
