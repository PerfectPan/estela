import { useSyncExternalStore } from "react";
import { useTheme } from "fumadocs-ui/provider/base";
import type { Dictionary } from "@/i18n/dictionary.en.ts";
import { MoonIcon } from "@/components/icons/moon-icon.tsx";
import { SunIcon } from "@/components/icons/sun-icon.tsx";
import { Button } from "@/components/ui/button.tsx";

const noop = () => () => {};

export function ThemeToggle({ t }: { t: Dictionary }) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false
  );
  const isDark = mounted && resolvedTheme === "dark";
  const label = isDark ? t.nav.themeToLight : t.nav.themeToDark;
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={label}
      title={label}
    >
      {isDark ? <SunIcon /> : <MoonIcon />}
    </Button>
  );
}
