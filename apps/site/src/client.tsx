import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";
import { StartClient } from "@tanstack/react-start/client";
import { isDocsPath, stripIndexHtmlSuffix } from "@/features/docs/docs-path.ts";

async function start(): Promise<void> {
  const normalized = stripIndexHtmlSuffix(window.location.pathname);
  if (normalized) {
    window.history.replaceState(null, "", `${normalized}${window.location.search}${window.location.hash}`);
  }
  if (isDocsPath(window.location.pathname)) {
    const lang = document.documentElement.lang;
    const preload = import("@/features/docs/preload-docs.ts")
      .then(({ preloadDocsForLocation }) => preloadDocsForLocation(window.location.pathname, lang))
      .catch((error) => console.error("Failed to preload docs page:", error));
    // Chinese readers await preload before hydration so switching away from English keeps `#nd-page` and scroll.
    if (lang === "zh-CN") {
      await preload;
    }
  }
  startTransition(() => {
    hydrateRoot(
      document,
      <StrictMode>
        <StartClient />
      </StrictMode>
    );
  });
}

void start();
