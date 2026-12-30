// @vitest-environment happy-dom
import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type { ReportTrace } from "@rivus/estela-core";
import type { Trace, TraceEvent } from "@rivus/estela-kernel";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vite-plus/test";
import { en } from "@/i18n/dictionary.en.ts";
import { TopBar } from "@/shell/top-bar.tsx";
import * as f from "../../test/support/fixtures.ts";
import { byId, useMount } from "../../test/support/mount.ts";
import { Bottlenecks } from "./bottlenecks/panel.tsx";
import { Inspector } from "./inspector/inspector.tsx";
import { createEventCache, cutAt, rawFetchKey, textChunks, TextView } from "./inspector/text-view.tsx";
import type { LoadedSession } from "./model/load-session.ts";
import { createWorkspaceState } from "./model/workspace-state.ts";
import { ErrorPanel } from "./error-panel.tsx";
import { Workspace } from "./workspace.tsx";

const { mount, unmount } = useMount();
const conn =
  (trace: Trace = f.sample(), sum: SessionSummary = { turns: 2, requests: 2 }) =>
  () =>
    Promise.resolve(f.driverOf({ open: () => Promise.resolve(f.fullView(trace, "t1", undefined, sum)) }));
const makeShadow = () => document.body.appendChild(document.createElement("div")).attachShadow({ mode: "open" });

describe("Workspace, Inspector, and Bottlenecks", () => {
  it("opens hits, renders standalone/report/embedded chrome, ErrorPanel, and live follow", async () => {
    const hit = f.hitOf("t1", { position: 8, ts: 8000, length: 1, before: "", match: "found" });
    const rated = f.sample();
    const r1 = rated.events.find((e) => e.id === "r1")!;
    if (r1.kind === "request") {
      r1.payload = { ...r1.payload, usage: { inputTokens: 100, outputTokens: 85 }, durationMs: 2000 };
    }
    const [lost, setLost] = createSignal(false);
    const c = conn(rated, { turns: 2, requests: 2, tokensPerSecond: 42.5 });
    const bar = (cr: () => string[], j: () => void, r: () => boolean) => (
      <TopBar
        crumbs={cr()}
        onJump={j}
        actions={
          r() ? (
            <button type="button" data-testid="exp">
              E
            </button>
          ) : undefined
        }
      />
    );
    const root = mount(() => (
      <Workspace mode="standalone" traceId="t1" connect={c} hit={hit} lost={lost} topBar={bar} />
    ));
    await f.tick();
    expect(byId(root, "inspector")?.textContent).toContain("found");
    expect(byId(root, "session-speed")?.textContent).toBe(`${en.speed.label}42.5 tok/s`);
    expect([byId(root, "connection-lost"), byId(root, "exp") !== null]).toEqual([null, true]);
    setLost(true);
    expect(byId(root, "connection-lost")).not.toBeNull();
    const jump = [...root.querySelectorAll<HTMLButtonElement>("header button")].find((b) =>
      b.textContent.includes("Go to events")
    );
    jump!.click();
    expect(document.activeElement).toBe(byId(root, "ledger"));
    unmount();

    const bad = mount(() => <Workspace mode="standalone" traceId="t1" connect={conn()} hit={{ ...hit, length: 9 }} />);
    await f.tick();
    expect(bad.textContent).toContain(en.workspace.matchUnavailable);
    unmount();

    const rep: ReportTrace = {
      trace: f.sample(),
      summary: { turns: 2, requests: 2 },
      events: [],
      total: 13,
      truncated: false
    };
    const repEl = mount(() => <Workspace mode="report" report={rep} />);
    await f.tick();
    expect([byId(repEl, "session-speed"), byId(repEl, "follow-toggle")]).toEqual([null, null]);
    unmount();

    const shadow = makeShadow();
    mount(() => <Workspace mode="embedded" connect={conn()} />, shadow);
    await f.tick();
    byId(shadow, "jump-to")!.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
    expect(shadow.activeElement).toBe(byId(shadow, "ledger"));
    const hostIn = document.body.appendChild(document.createElement("input"));
    hostIn.focus();
    const key = new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true, cancelable: true });
    hostIn.dispatchEvent(key);
    expect([document.activeElement, key.defaultPrevented]).toEqual([hostIn, false]);
    unmount();

    const retry = vi.fn<() => void>();
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    try {
      const e1 = mount(() => <ErrorPanel failure={{ kind: "error", reason: "boom" }} onRetry={retry} embedded />);
      expect(e1.querySelectorAll("a")).toHaveLength(0);
      e1.querySelector("button")!.click();
      unmount();
      const p1 = mount(() => <ErrorPanel failure={{ kind: "error", reason: "boom" }} onRetry={retry} />);
      expect(p1.querySelectorAll("a")).toHaveLength(1);
      unmount();
      const e2 = mount(() => <ErrorPanel failure={{ kind: "lost", reason: "lost" }} onRetry={retry} embedded />);
      e2.querySelector("button")!.click();
      expect([byId(e2, "connection-lost"), reload.mock.calls.length, retry.mock.calls.length]).toEqual([null, 0, 2]);
      unmount();
    } finally {
      reload.mockRestore();
    }

    const q = f.followQueue();
    const base = f.sample();
    const follow = {
      kind: "stream" as const,
      start: async () => ({ followId: "f1", revision: 1 }),
      view: async () => f.fullView(base, "t1", 1),
      subscribe: () => q.stream()
    };
    const live = f.driverOf({ open: async () => f.fullView(base, "t1", 1, { turns: 2, requests: 2 }), follow });
    const liveEl = mount(() => <Workspace mode="standalone" traceId="t1" connect={async () => live} />);
    await f.tick();
    const toggle = () => byId(liveEl, "follow-toggle")!;
    const liveLedger = byId(liveEl, "ledger")!;
    expect(toggle().dataset.state).toBe("live");
    q.push({ kind: "error", revision: 1, updatedAt: 2, reason: "busy" });
    await f.tick();
    expect([toggle().dataset.state, byId(liveEl, "ledger") === liveLedger]).toEqual(["error", true]);
    expect(byId(liveEl, "follow-error")?.getAttribute("role")).toBe("alert");
    expect(byId(liveEl, "follow-error")?.textContent).toContain("busy");
    toggle().click();
    expect([toggle().dataset.state, toggle().getAttribute("aria-pressed"), q.cancels()]).toEqual([
      "paused",
      "false",
      1
    ]);
    unmount();

    // E1 & E2: unrecorded timestamps (startedAt: 0, event ts: 0) never show 1970, hide brush/axis, and set aria-label fallback.
    const untimed: Trace = {
      ...f.baseTrace,
      session: { id: "untimed", startedAt: 0 },
      events: [
        f.event({ id: "u0", seq: 0, ts: 0, kind: "user", payload: { text: "Hi" } }),
        f.event({ id: "u1", seq: 1, ts: 0, kind: "request", payload: { usage: { inputTokens: 100 } } })
      ]
    };
    const uEl = mount(() => <Workspace mode="standalone" traceId="u1" connect={conn(untimed, { requests: 1 })} />);
    await f.tick();
    expect(uEl.textContent).not.toContain("1970");
    expect(uEl.querySelector("section")?.getAttribute("aria-label")).toBe(en.common.session);
    expect(byId(uEl, "timeline-range")?.textContent).toBe("2 events");
    expect(byId(uEl, "brush-from")).toBeNull();
    expect(byId(uEl, "brush-to")).toBeNull();
    unmount();

    const wrappedTitle: Trace = {
      ...untimed,
      session: { id: "wrapped", title: "<USER_REQUEST>\nFix layout\n</USER_REQUEST>", startedAt: 0 }
    };
    const wEl = mount(() => <Workspace mode="standalone" traceId="w1" connect={conn(wrappedTitle, { requests: 1 })} />);
    await f.tick();
    expect(wEl.querySelector("h1")?.textContent).toBe("Fix layout");
    expect(wEl.querySelector("section")?.getAttribute("aria-label")).toBe("Fix layout");
  });

  it("handles LRU cache, text chunking, Inspector Raw invalidation, and Bottlenecks", async () => {
    const loads: string[] = [];
    const get = createEventCache<string>(async (id) => (loads.push(id), id), 2);
    for (const id of ["a", "b", "a", "c", "a", "b"]) {
      await get(id);
    }
    expect(loads).toEqual(["a", "b", "c", "b"]);
    let n = 0;
    const flakey = createEventCache(() => (++n === 1 ? f.reject("x") : Promise.resolve("ok")));
    await expect(flakey("a")).rejects.toThrow("x");
    await Promise.resolve();
    await expect(flakey("a")).resolves.toBe("ok");
    expect([rawFetchKey("raw", ["e0"]), rawFetchKey("input", ["e0"])]).toEqual(["e0", undefined]);
    expect(textChunks("aaaa\nbbbb\ncccc\n", 6, 3)).toEqual({ head: "aaaa\nbbbb\n", rest: ["cccc\n"] });
    expect(cutAt("a😀b", 2)).toBe(1);
    const em = textChunks("x😀😀😀", 2, 2);
    expect([em.head, ...em.rest].every((p) => !/[\uD800-\uDBFF]$/.test(p))).toBe(true);

    const weird = "rec\x1fwith\x1fsep";
    const ev = (id: string, text: string, line = 1) =>
      f.event({
        id,
        seq: 0,
        ts: 1000,
        kind: "user",
        payload: { text },
        source: { file: "0", offset: 0, length: 50, line }
      });
    const trace: Trace = { ...f.baseTrace, events: [ev(weird, "same")] };
    const fetched: string[] = [];
    let ver = 1;
    const mk = (traceId: string, t: Trace, resetGen: number): LoadedSession => ({
      traceId,
      trace: t,
      summary: { turns: 1 },
      resetGen,
      event: async (id) => (fetched.push(id), { ...ev(id, `v${ver}`), originalStatus: "available", original: { ver } })
    });
    const [sess, setSess] = createSignal(mk("t1", trace, 1));
    const shadow = makeShadow();
    mount(() => {
      const st = createWorkspaceState(sess);
      st.select({ kind: "event", eventId: weird });
      st.setTab("raw");
      return <Inspector state={st} start={0} />;
    }, shadow);
    await f.tick();
    expect([fetched, shadow.textContent.includes('"ver": 1')]).toEqual([[weird], true]);
    setSess(mk("t1", { ...trace, events: [...trace.events, ev("e2", "next", 2)] }, 1));
    await f.tick();
    expect(fetched).toHaveLength(1);
    ver = 2;
    setSess(mk("t1", trace, 2));
    await f.tick();
    expect([fetched.length, shadow.textContent.includes('"ver": 2')]).toEqual([2, true]);
    ver = 3;
    setSess(mk("t2", { ...trace, events: [ev(weird, "same", 6)] }, 2));
    await f.tick();
    expect(fetched).toHaveLength(3);
    const tabs = [...shadow.querySelectorAll<HTMLElement>('[role="tab"]')];
    tabs[4]!.focus();
    const key = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, composed: true });
    shadow.querySelector('[role="tablist"]')!.dispatchEvent(key);
    expect(shadow.activeElement).toBe(tabs[0]);
    unmount();

    const [cur, setEvs] = createSignal<TraceEvent[]>([
      f.event({ id: "c", kind: "tool_call", payload: { name: "Send", callId: "a" } }),
      f.event({ id: "o", kind: "tool_result", payload: { callId: "a", output: "", isError: true } }),
      f.event({ id: "r", kind: "request", payload: { usage: { inputTokens: 0, outputTokens: 0 } } })
    ]);
    const bt = f.sample();
    const host = mount(() => (
      <Bottlenecks
        state={createWorkspaceState(() => ({
          traceId: "t",
          trace: { ...bt, events: cur() },
          summary: {},
          event: f.noEv
        }))}
      />
    ));
    expect([host.textContent.includes("$0.00"), host.textContent.includes("0 B")]).toEqual([true, true]);
    setEvs([
      f.event({ id: "c", kind: "tool_call", payload: { name: "Send", callId: "b" } }),
      f.event({ id: "r", kind: "request", payload: { model: "unpriced", usage: { inputTokens: 1, outputTokens: 2 } } })
    ]);
    expect(host.textContent).not.toContain("$");
    expect(host.textContent).toContain("No individual request could be priced.");
    setEvs([f.event({ id: "only", kind: "tool_result", payload: { callId: "a", isError: true } })]);
    expect(host.textContent).toContain("Unpaired results (1) include 1 marked failed");
    setEvs([
      f.event({ id: "dupe", kind: "tool_call", payload: { name: "List", callId: "1" } }),
      f.event({ id: "o", kind: "tool_result", payload: { callId: "1", output: "树" } }),
      f.event({ id: "dupe", kind: "tool_call", payload: { name: "List", callId: "2" } }),
      f.event({ id: "o2", kind: "tool_result", payload: { callId: "2" } })
    ]);
    expect(host.querySelector("th[scope=row] button")?.hasAttribute("disabled")).toBe(true);
    expect(host.querySelector("td[title]")?.getAttribute("title")).toBe("3 B from 1 of 2 paired results");
    const many = Array.from({ length: 27 }, (_, i) =>
      f.event({
        id: `c${i}`,
        kind: "tool_call",
        payload: { name: i < 25 ? `n-${i}` : "<b>Check</b>\u202e", callId: `i${i}` }
      })
    );
    setEvs(many);
    expect(host.querySelectorAll("tbody tr")).toHaveLength(25);
    expect([host.querySelector("tbody th")?.textContent, host.querySelector("tbody b")]).toEqual([
      "<b>Check</b><U+202E>",
      null
    ]);
    host.querySelector<HTMLButtonElement>("table + button")!.click();
    expect(host.querySelectorAll("tbody tr")).toHaveLength(26);
    unmount();

    const jsonText = '{\n  "Path": "~/a.md",\n  "count": 2,\n  "ok": true\n}';
    const writeText = vi.fn<(v: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const tv = mount(() => (
      <TextView
        text={jsonText}
        match={{
          event: f.event({ id: "j1", kind: "user", payload: { text: jsonText } }),
          text: jsonText,
          pattern: /"Path": "~\/a\.md"/i
        }}
      />
    ));
    expect(byId(tv, "inspector-body")?.textContent).toBe(jsonText);
    expect(tv.querySelectorAll("mark")).toHaveLength(1);
    expect(tv.querySelector("mark")?.textContent).toBe('"Path": "~/a.md"');
    expect(byId(tv, "inspector-body")?.contains(byId(tv, "copy-text"))).toBe(false);
    byId(tv, "copy-text")!.click();
    await f.tick();
    expect(writeText).toHaveBeenCalledWith(jsonText);
    unmount();

    const resEl = mount(() => <Workspace mode="standalone" traceId="t1" connect={conn()} />);
    await f.tick();
    const tResize = byId(resEl, "timeline-resizer")!;
    tResize.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(resEl.querySelector("[data-testid=timeline-plot]")?.closest("div")?.style.height).not.toBe("");
    tResize.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(resEl.querySelector("[data-testid=timeline-plot]")?.closest("div")?.style.height).toBe("");
    const iResize = byId(resEl, "inspector-resizer")!;
    iResize.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(byId(resEl, "workspace-split")?.style.getPropertyValue("--inspector-w")).toBe("494px");
    iResize.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(byId(resEl, "workspace-split")?.style.getPropertyValue("--inspector-w")).toBe("");
  });
});
