// @vitest-environment happy-dom
import type { SessionListRow } from "@rivus/estela-core";
import { batch } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { browserEn } from "@/i18n/browser.en.ts";
import { en } from "@/i18n/dictionary.en.ts";
import { hitOf } from "../../test/support/fixtures.ts";
import { byId, useMount } from "../../test/support/mount.ts";
import { BrowserRail } from "./browser-rail.tsx";
import { SessionBrowser } from "./session-browser.tsx";
import * as views from "./session-preview.tsx";

type Ready = Extract<SessionListRow, { state: "ready" }>;
const { mount, unmount } = useMount();
const baseRow = { agent: "claude-code", lastActiveAt: 1000, sizeBytes: 10, state: "ready" as const };
const mk = (p: Partial<Ready>): SessionListRow => ({ traceId: "t1", ...baseRow, ...p });
const rows = ["a", "b"].map((id) => mk({ traceId: id, agent: "fake", failedTools: id === "b" ? 1 : 0 }));
const hits = new Map(rows.map((r) => [r.traceId, hitOf(r.traceId)]));
const no = () => undefined;

vi.mock("@/shell/client.ts", () => ({ connectionLost: () => false }));
vi.mock("@/shell/session-store.ts", () => ({
  createSessionStore: () => ({
    rows: () => rows,
    matches: () => new Set(hits.keys()),
    hits: () => hits,
    agents: () => [],
    pending: () => 0,
    pricesVersion: no,
    loaded: () => true,
    error: no,
    contentEnabled: () => true,
    searching: () => false,
    skipped: () => 0
  })
}));
afterEach(() => vi.restoreAllMocks());

describe("SessionBrowser and SessionPreview", () => {
  it("previews and opens the visible hit immediately when a filter hides the selected row", () => {
    const pane = vi.spyOn(views, "SessionPreview");
    const onOpen = vi.fn<Parameters<typeof SessionBrowser>[0]["onOpen"]>();
    const root = mount(() => <SessionBrowser onOpen={onOpen} />);
    const props = pane.mock.calls[0]![0];
    const list = root.querySelector('[role="listbox"]')!;
    const filter = root.querySelector<HTMLInputElement>("#has-failed-tools")!;
    expect([props.row.traceId, props.hit]).toEqual(["a", hits.get("a")]);
    batch(() => {
      filter.click();
      list.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect([props.row.traceId, props.hit]).toEqual(["b", hits.get("b")]);
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("b", hits.get("b"));
    expect(byId(root, "content-match")?.textContent).toContain("b reply");
    filter.click();
    expect(list.querySelector('[aria-selected="true"]')?.getAttribute("data-trace-id")).toBe("b");
  });

  it("shows output speed only for valid non-negative finite rates and renders list-cost", () => {
    const agents = [{ id: "claude-code", displayName: "Claude Code", count: 1 }];
    const show = (r?: number) => {
      const row = mk({ requests: 2, tokensPerSecond: r });
      return mount(() => <views.SessionPreview row={row} agents={agents} now={2000} onOpen={no} />);
    };
    for (const [rate, text] of [
      [42.5, "42.5 tok/s"],
      [0, "0 tok/s"]
    ] as const) {
      const el = show(rate);
      expect([byId(el, "list-speed")?.textContent, byId(el, "list-speed")?.getAttribute("title")]).toEqual([
        `${text}${en.speed.label}`,
        en.speed.basis
      ]);
      expect(el.querySelectorAll('[data-testid="list-cost"]')).toHaveLength(1);
      unmount();
    }
    for (const bad of [undefined, Number.POSITIVE_INFINITY, Number.NaN, -1, JSON.parse("null")]) {
      const el = show(bad);
      expect([byId(el, "list-speed"), el.textContent.includes("tok/s")]).toEqual([null, false]);
      unmount();
    }

    const wrapped = mk({
      title: "<USER_REQUEST>\nHello Estela\n</USER_REQUEST>",
      firstPrompt: "<USER_REQUEST>Truncated prompt without closing tag"
    });
    const wEl = mount(() => <views.SessionPreview row={wrapped} agents={agents} now={2000} onOpen={no} />);
    expect(wEl.querySelector("h2")?.textContent).toBe("Hello Estela");
    expect(wEl.textContent).toContain("Truncated prompt without closing tag");
    expect(wEl.textContent).not.toContain("<USER_REQUEST>");
    unmount();

    const flags = { compaction: false, subagents: false, failed: false };
    const mountRail = (railAgents: Parameters<typeof BrowserRail>[0]["agents"]) =>
      mount(() => (
        <BrowserRail
          agents={railAgents}
          agent={undefined}
          onAgent={no}
          projects={[]}
          project={undefined}
          onProject={no}
          flags={flags}
          onToggleFlag={no}
        />
      ));
    const railSome = mountRail([
      { id: "claude-code", displayName: "Claude Code", count: 3 },
      { id: "codex", displayName: "Codex", count: 0 }
    ]);
    expect(railSome.querySelector("details")?.hasAttribute("open")).toBe(false);
    expect(railSome.querySelector("summary")?.textContent).toContain("1");
    unmount();

    const railNone = mountRail([{ id: "codex", displayName: "Codex", count: 0 }]);
    expect(railNone.querySelector("details")?.hasAttribute("open")).toBe(true);
    unmount();

    const origMatch = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (q: string) => ({
        matches: q.includes("max-width: 1279.98px"),
        media: q,
        onchange: null,
        addListener: no,
        removeListener: no,
        addEventListener: no,
        removeEventListener: no,
        dispatchEvent: () => false
      })
    });
    try {
      const onOpenNarrow = vi.fn<Parameters<typeof SessionBrowser>[0]["onOpen"]>();
      const narrow = mount(() => <SessionBrowser onOpen={onOpenNarrow} />);
      const bar = byId(narrow, "mobile-session-bar");
      expect(bar?.querySelector("button")?.textContent).toContain(browserEn.openMatch);
      bar?.querySelector("button")?.click();
      expect(onOpenNarrow).toHaveBeenCalledTimes(1);
      narrow.querySelector<HTMLElement>('[data-trace-id="b"]')?.click();
      expect(onOpenNarrow).toHaveBeenLastCalledWith("b", hits.get("b"));
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, value: origMatch });
    }
  });
});
