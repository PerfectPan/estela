import type { LocaleSnapshot } from "@deepseek-ai/dsh-client-locale/client";
import type { ThemeSnapshot } from "@deepseek-ai/dsh-client-ui-theme/client";
import type { EventDetail, TraceViewAppend, TraceViewResult } from "@rivus/estela-core";
import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test";

const stubbedDom = vi.hoisted(() => {
  if (typeof globalThis.window === "undefined") {
    const doc = { addEventListener() {} };
    Object.assign(globalThis, { window: { document: doc }, document: doc, HTMLElement: class {} });
    return true;
  }
  return false;
});

import { NoLogError, StaleError } from "@rivus/estela-web/embed";
import * as ap from "../src/client/appearance.ts";
import * as fl from "../src/client/follow.ts";
import { createEstelaSource, mapChannelFailure } from "../src/client/source.ts";
import type * as T from "../src/client/types.ts";
import { observeViewHeight } from "../src/client/view-height.ts";
import * as ch from "../src/contract/channel.ts";

afterEach(() => vi.useRealTimers());
afterAll(() => {
  if (stubbedDom) {
    for (const k of ["window", "document", "HTMLElement"]) {
      Reflect.deleteProperty(globalThis, k);
    }
  }
});

const TRACE_BASE = { schema: "estela" as const, agent: "dsh", session: { id: "sess-1" }, capabilities: [] };
const viewOf = (traceId = "trace-1", revision?: number): TraceViewResult => ({
  kind: "full",
  traceId,
  summary: {},
  bytes: 10,
  revision,
  trace: { ...TRACE_BASE, agents: [{ id: "main" }], events: [], skipped: [] }
});
const srcPos = { file: "0", offset: 0, length: 10, line: 1 };
const evDetail: EventDetail = {
  id: "ev-9",
  seq: 1,
  ts: 1767225601000,
  kind: "tool_call",
  payload: { callId: "c-1", name: "read", args: { path: "a.ts" } },
  source: srcPos,
  originalStatus: "available",
  original: { raw: 1 }
};
const src = (fn: (ep: ch.ChannelEndpoint, p: unknown) => T.ClientRpcResult<unknown>, id = "s", s?: T.ClientSessions) =>
  createEstelaSource(
    {
      call: async <E extends ch.ChannelEndpoint>(_c: typeof ch.CHANNEL, ep: E, p: ch.ChannelInput<E>) =>
        fn(ep, p) as T.ClientRpcResult<ch.ChannelResult<E>>
    } satisfies T.ClientRpc,
    id,
    s
  );

async function gz(value: unknown) {
  const s = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(s).arrayBuffer());
  return { encoding: "gzip-base64" as const, data: btoa(String.fromCharCode(...bytes)) };
}

function fakeBinding(running = false) {
  let ev: T.SessionEventWindowLike = { entries: [], revision: 0, change: { kind: "replace", entries: [] } };
  let sess: T.SessionSnapshotLike = { running, openState: "open" };
  const [evFns, sFns] = [new Set<() => void>(), new Set<() => void>()];
  const sub = (s: Set<() => void>) => (fn: () => void) => (s.add(fn), () => s.delete(fn));
  const eventSource = { getSnapshot: () => ev, subscribe: sub(evFns) };
  const session = { getSnapshot: () => sess, subscribe: sub(sFns) };
  const sessions: T.ClientSessions = {
    binding: (id) => (id === "sess-1" ? { sessionId: id, eventSource, session } : undefined)
  };
  return {
    sessions,
    counts: () => [evFns.size, sFns.size],
    emitEv: (change: T.SessionEventWindowLike["change"]) => {
      ev = { entries: ev.entries, revision: ev.revision + 1, change };
      evFns.forEach((f) => f());
    },
    emitSess: (patch: Partial<T.SessionSnapshotLike>) => {
      sess = { ...sess, ...patch };
      sFns.forEach((f) => f());
    }
  };
}

const EV = { kind: "append", entries: [{ type: "event" }] } as const;
const startFol = (running = false) => {
  const fake = fakeBinding(running);
  const fol = fl.createSessionFollower(fake.sessions, "sess-1")!;
  let n = 0;
  const off = fol.subscribe(() => void (n += 1));
  return { fake, fol, off, step: (ms: number) => (vi.advanceTimersByTime(ms), n) };
};

describe("createSessionFollower & live refresh", () => {
  it("debounces durable events, ignores transient/prepend, retries once, ticks only while running, and cleans up", () => {
    vi.useFakeTimers();
    const { fake, fol, step, off } = startFol(false);
    expect([fake.counts(), step(fl.SUBAGENT_TICK_MS * 3)]).toEqual([[1, 1], 0]);
    fake.emitEv({ kind: "append", entries: [{ type: "transient" }] });
    fake.emitEv({ kind: "prepend", entries: [{ type: "event" }] });
    expect(step(fl.DSH_FLUSH_SETTLE_MS * 2)).toBe(0);
    fake.emitEv(EV);
    fake.emitEv({ kind: "settle-assistant" });
    expect([step(fl.DSH_FLUSH_SETTLE_MS - 1), step(1)]).toEqual([0, 1]);
    fol.noteRefresh(20, false);
    expect([step(fl.TRAILING_RETRY_MS - 1), step(1)]).toEqual([1, 2]);
    fol.noteRefresh(20, false);
    expect(step(fl.TRAILING_RETRY_MS * 3)).toBe(2);
    fake.emitSess({ running: true });
    expect(step(fl.SUBAGENT_TICK_MS)).toBe(3);
    fake.emitSess({ running: false });
    expect([step(fl.DSH_FLUSH_SETTLE_MS), step(fl.SUBAGENT_TICK_MS * 3)]).toEqual([4, 4]);
    off();
    expect(fake.counts()).toEqual([0, 0]);
  });

  it("degrades on missing/throwing bindings, enforces adaptive cooldowns, and catches late settle events", () => {
    vi.useFakeTimers();
    const bad: T.ClientSessions = {
      binding() {
        throw new Error("dsh error");
      }
    };
    expect(fl.createSessionFollower(undefined, "sess-1")).toBeUndefined();
    expect(fl.createSessionFollower(bad, "sess-1")).toBeUndefined();
    const s1 = startFol(false);
    s1.fol.noteRefresh(500, true);
    s1.fake.emitEv(EV);
    expect([s1.step(1999), s1.step(1)]).toEqual([0, 1]);
    s1.off();
    const s2 = startFol(false);
    s2.fake.emitEv(EV);
    s2.step(fl.DSH_FLUSH_SETTLE_MS - 10);
    s2.fake.emitEv(EV);
    expect(s2.step(10)).toBe(1);
    s2.fol.beginRefresh();
    s2.step(5);
    s2.fol.noteRefresh(5, true);
    expect([s2.step(499), s2.step(1)]).toEqual([1, 2]);
    s2.fol.beginRefresh();
    s2.fol.noteRefresh(5, true);
    expect(s2.step(fl.SUBAGENT_TICK_MS * 3)).toBe(2);
    s2.off();
    const s3 = startFol(true);
    s3.fol.beginRefresh();
    s3.step(fl.SUBAGENT_TICK_MS + 500);
    s3.fol.noteRefresh(3000, true);
    expect([s3.step(11_999), s3.step(1)]).toEqual([0, 1]);
    s3.off();
  });

  it("retries NoLogError once, skips trace/view when traceId unchanged, and decodes append deltas", async () => {
    vi.useFakeTimers();
    const fake = fakeBinding(false);
    let curId: string | undefined;
    const calls: Array<{ ep: string; p: unknown }> = [];
    const view = viewOf("trace-1", 1);
    const ev1 = { id: "u1", seq: 1, ts: 1000, kind: "user" as const, payload: { text: "new turn" }, source: srcPos };
    const delta: TraceViewAppend = {
      kind: "append",
      traceId: "trace-2",
      baseRevision: 1,
      revision: 2,
      session: { id: "sess-1" },
      agents: [{ id: "main" }],
      skipped: [],
      sourceFiles: ["session.v4.jsonl"],
      view: { fitted: false, maxString: 4096 },
      summary: { turns: 1 },
      bytes: 80,
      events: [ev1]
    };
    const source = src(
      (ep, p) => {
        calls.push({ ep, p });
        if (ep === "session/open") {
          return curId
            ? { ok: true, value: { traceId: curId } }
            : { ok: false, error: { code: "estela/no-log", message: "no log" } };
        }
        return { ok: true, value: (p as ch.ChannelInput<"trace/view">).sinceTraceId ? delta : view };
      },
      "sess-1",
      fake.sessions
    );
    let signals = 0;
    const off = source.subscribe!(() => void (signals += 1));
    fake.emitEv(EV);
    vi.advanceTimersByTime(fl.DSH_FLUSH_SETTLE_MS);
    expect(signals).toBe(1);
    await expect(source.open()).rejects.toBeInstanceOf(NoLogError);
    vi.advanceTimersByTime(fl.TRAILING_RETRY_MS);
    expect(signals).toBe(2);
    curId = "trace-1";
    const opened = await source.open();
    expect(opened.traceId).toBe("trace-1");
    calls.length = 0;
    expect(await source.refresh!(opened)).toBeUndefined();
    expect(calls).toEqual([{ ep: "session/open", p: { sessionId: "sess-1" } }]);
    curId = "trace-2";
    calls.length = 0;
    expect(await source.refresh!(opened)).toEqual(delta);
    expect(calls[1]).toEqual({ ep: "trace/view", p: { traceId: "trace-2", sinceTraceId: "trace-1" } });
    off();
  });
});

describe("createEstelaSource", () => {
  it("maps refusal codes, retries stale up to 3 times, forwards event traceId, decodes gzip, and exports reports", async () => {
    expect(mapChannelFailure({ code: "estela/no-log", message: "no file" })).toBeInstanceOf(NoLogError);
    expect(mapChannelFailure({ code: "estela/stale", message: "changed" })).toBeInstanceOf(StaleError);
    for (const code of ch.CHANNEL_ERROR_CODES.filter((c) => c !== "estela/no-log" && c !== "estela/stale")) {
      const e = mapChannelFailure({ code, message: `refused: ${code}` });
      expect([e instanceof NoLogError || e instanceof StaleError, e.message]).toEqual([false, `refused: ${code}`]);
    }
    expect(mapChannelFailure({ code: "gateway/bad-request", message: "" }).message).toBe("gateway/bad-request");
    const calls: Array<{ ep: string; p: unknown }> = [];
    let [opens, staleLeft] = [0, 2];
    const source = src((ep, p) => {
      calls.push({ ep, p });
      if (ep === "session/open") {
        return { ok: true, value: { traceId: `trace-${++opens}` } };
      }
      if (ep === "trace/view") {
        return staleLeft-- > 0
          ? { ok: false, error: { code: "estela/stale", message: "changed" } }
          : { ok: true, value: viewOf((p as ch.ChannelInput<"trace/view">).traceId) };
      }
      return { ok: true, value: evDetail };
    }, "sess-42");
    expect([(await source.open()).traceId, calls.length]).toEqual(["trace-3", 6]);
    expect(await source.event("trace-older", "ev-9")).toBe(evDetail);
    expect(calls.at(-1)).toEqual({ ep: "trace/event", p: { traceId: "trace-older", id: "ev-9" } });
    [staleLeft, calls.length] = [10, 0];
    await expect(source.open()).rejects.toBeInstanceOf(StaleError);
    expect(calls).toHaveLength(8);

    const [encView, encEv] = await Promise.all([gz(viewOf("trace-gz")), gz(evDetail)]);
    const gzSrc = src((ep) => ({
      ok: true,
      value: ep === "session/open" ? { traceId: "trace-gz" } : ep === "trace/event" ? encEv : encView
    }));
    expect([(await gzSrc.open()).traceId, await gzSrc.event("trace-gz", "ev-9")]).toEqual(["trace-gz", evDetail]);
    const badViews = [
      { kind: "full", traceId: "t", bytes: 1, trace: { events: [] }, summary: {} },
      { ...viewOf("t"), trace: { ...viewOf("t").trace, events: [null] } }
    ];
    for (const bv of badViews) {
      const enc = await gz(bv);
      const s = src((ep) => ({ ok: true, value: ep === "session/open" ? { traceId: "t" } : enc }));
      await expect(s.open()).rejects.toThrow("invalid trace view payload");
    }
    const badEv = await gz({ ...evDetail, payload: {} });
    await expect(src(() => ({ ok: true, value: badEv })).event("t", "e")).rejects.toThrow(
      "invalid trace event payload"
    );
    vi.stubGlobal("DecompressionStream", undefined);
    try {
      await expect(gzSrc.open()).rejects.toThrow("DecompressionStream");
    } finally {
      vi.unstubAllGlobals();
    }

    vi.useFakeTimers();
    const clicked: Array<{ href: string; download: string }> = [];
    let removed = false;
    const anchor = {
      href: "",
      download: "",
      style: { display: "" },
      click() {
        clicked.push({ href: this.href, download: this.download });
      },
      remove: () => void (removed = true)
    };
    const prevDoc = globalThis.document;
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:estela-report-test");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fakeDoc = { addEventListener() {}, createElement: () => anchor, body: { append() {} } };
    Object.assign(globalThis, { document: fakeDoc });
    try {
      const meta = { filename: "estela-report-s.html", truncated: true, events: 2000, total: 2500 };
      const repSrc = src(() => ({ ok: true, value: { ...meta, html: "<!doctype html>" } }));
      expect(await repSrc.exportReport!("trace-9", "zh-CN")).toEqual(meta);
      expect([clicked, removed]).toEqual([[{ href: "blob:estela-report-test", download: meta.filename }], true]);
      vi.advanceTimersByTime(1_000);
      expect(revokeUrl).toHaveBeenCalledWith("blob:estela-report-test");
      const badRep = src(() => ({ ok: true, value: { filename: "", html: "" } }));
      await expect(badRep.exportReport!("t", "en")).rejects.toThrow("invalid report export payload");
    } finally {
      Object.assign(globalThis, { document: prevDoc });
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  });
});

describe("appearance & observeViewHeight", () => {
  const fonts = { fontSizes: { text: 14, code: 11, terminal: 13 }, fontFamilies: { text: "", code: "", terminal: "" } };
  const tSnap = (c: "light" | "dark", tokens: Record<string, string> = {}): ThemeSnapshot => ({
    ...fonts,
    preference: c,
    active: { id: c, colorScheme: c, tokens },
    themes: [],
    revision: 0
  });
  const lSnap = (active: string): LocaleSnapshot => ({ active, locales: [], revision: 0 });

  function appHarness(scheme: "light" | "dark", locale: string) {
    let [theme, loc, writes] = [tSnap(scheme), lSnap(locale), 0];
    const [attrs, styles] = [new Map<string, string>(), new Map<string, string>()];
    const [tFns, lFns, cleanups] = [
      new Set<(s: ThemeSnapshot) => void>(),
      new Set<(s: LocaleSnapshot) => void>(),
      new Set<() => void>()
    ];
    const target: ap.AppearanceTarget = {
      getAttribute: (n) => attrs.get(n) ?? null,
      setAttribute: (n, v) => (attrs.set(n, v), void (writes += 1)),
      style: {
        setProperty: (n, v) => {
          if (v === null) {
            styles.delete(n);
          } else {
            styles.set(n, v);
          }
        },
        removeProperty: (n) => (styles.delete(n), "")
      }
    };
    const ctx: T.AppearanceContext = {
      theme: { getTheme: () => theme },
      locale: { getLocale: () => loc },
      on(ev: "theme/change" | "locale/change", fn: ((s: ThemeSnapshot) => void) | ((s: LocaleSnapshot) => void)) {
        const [set, f] = [ev === "theme/change" ? tFns : lFns, fn as never];
        set.add(f);
        return () => void set.delete(f);
      },
      effect(cb) {
        const cleanup = cb();
        const dispose = () => (cleanups.delete(dispose), cleanup?.());
        cleanups.add(dispose);
        return dispose;
      }
    };
    return {
      ctx,
      target,
      attrs,
      styles,
      writes: () => writes,
      counts: () => [tFns.size, lFns.size],
      emitTheme: (s: "light" | "dark", tokens: Record<string, string> = {}) => {
        theme = tSnap(s, tokens);
        tFns.forEach((f) => f(theme));
      },
      emitLocale: (a: string) => {
        loc = lSnap(a);
        lFns.forEach((f) => f(loc));
      },
      disposeAll: () => Array.from(cleanups).forEach((d) => d())
    };
  }

  it("maps theme/locale/tokens, syncs live without touching documentElement, and cleans up", () => {
    expect([ap.resolveEstelaTheme(tSnap("light")), ap.resolveEstelaTheme(tSnap("dark"))]).toEqual(["light", "dark"]);
    const locs = ["zh", "zh-CN", "ZH-Hans", "en", "ja"].map((l) => ap.resolveEstelaLocale(lSnap(l)));
    expect(locs).toEqual(["zh-CN", "zh-CN", "zh-CN", "en", "en"]);
    const base = ap.resolveHostTokens(tSnap("light"));
    expect(base["--estela-host-bg"]).toBe("var(--dsw-alias-bg-base)");
    expect(base["--estela-host-secondary"]).toBe("var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1))");
    expect(base["--estela-host-fg"]).toBe("var(--dsw-alias-label-primary)");
    expect([base["--estela-host-font-sans"], base["--estela-host-font-mono"], base["--estela-host-radius"]]).toEqual([
      "var(--dsw-font-family)",
      "var(--ds-font-family-code)",
      "var(--dsw-radius-sm)"
    ]);
    expect(Object.values(base).some((v) => /#[0-9a-f]{3,8}\b/i.test(v))).toBe(false);

    const rootWrites: string[] = [];
    const dataset = new Proxy<Record<string, string>>(
      {},
      { set: (_o, k) => (rootWrites.push(`d:${String(k)}`), true) }
    );
    const documentElement = {
      setAttribute: (n: string) => rootWrites.push(`a:${n}`),
      set lang(v: string) {
        rootWrites.push(`l:${v}`);
      },
      dataset
    };
    vi.stubGlobal("document", { documentElement });
    try {
      const h = appHarness("light", "en");
      const dispose = ap.bindAppearance(h.ctx, h.target);
      expect([h.attrs.get("data-theme"), h.attrs.get("lang"), h.counts()]).toEqual(["light", "en", [1, 1]]);
      expect(h.styles.get("--estela-host-bg")).toBe("var(--dsw-alias-bg-base)");
      expect(h.styles.get("--estela-host-link")).toBe("var(--dsw-alias-link)");
      h.emitTheme("dark", { "--dsw-alias-bg-base": "rgb(10, 20, 30)", "--dsw-alias-link": "rgb(100, 150, 255)" });
      h.emitLocale("zh");
      expect([h.attrs.get("data-theme"), h.attrs.get("lang")]).toEqual(["dark", "zh-CN"]);
      expect(h.styles.get("--estela-host-bg")).toBe("rgb(10, 20, 30)");
      expect(h.styles.get("--estela-host-link")).toBe("rgb(100, 150, 255)");
      expect(h.styles.get("--estela-host-selection")).toBe("color-mix(in srgb, rgb(100, 150, 255) 10%, transparent)");
      h.emitLocale("ja");
      expect(h.attrs.get("lang")).toBe("en");
      const before = h.writes();
      dispose();
      h.emitTheme("light");
      h.emitLocale("zh");
      expect([h.counts(), h.styles.size, h.writes()]).toEqual([[0, 0], 0, before]);
      expect([h.attrs.get("data-theme"), h.attrs.get("lang")]).toEqual(["dark", "en"]);
      const h2 = appHarness("dark", "zh");
      ap.bindAppearance(h2.ctx, h2.target);
      h2.disposeAll();
      h2.emitTheme("light");
      h2.emitLocale("en");
      expect([h2.counts(), h2.attrs.get("data-theme"), h2.attrs.get("lang")]).toEqual([[0, 0], "dark", "zh-CN"]);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(rootWrites).toEqual([]);
  });

  it("sizes wrapper to scroller minus overlays, tracks resize/mutations, and resets on dispose", () => {
    class FakeEl {
      parentElement: FakeEl | null;
      children: FakeEl[] = [];
      clientHeight: number;
      style = { height: "" };
      computed: { overflowY: string; position: string };
      rect: { top: number; bottom: number; height: number };
      constructor(p?: FakeEl, h = 0, oy = "visible", pos = "static", rect = { top: 0, bottom: 0, height: 0 }) {
        [this.parentElement, this.clientHeight, this.computed, this.rect] = [
          p ?? null,
          h,
          { overflowY: oy, position: pos },
          rect
        ];
        p?.children.push(this);
      }
      contains(t: FakeEl) {
        for (let c: FakeEl | null = t; c; c = c.parentElement) {
          if (c === this) {
            return true;
          }
        }
        return false;
      }
      getBoundingClientRect() {
        return this.rect;
      }
    }
    const [resizes, mutations, observed] = [[] as Array<() => void>, [] as Array<() => void>, new Set<unknown>()];
    let disconnected = false;
    const makeObs = (list: Array<() => void>, track: boolean) =>
      class {
        constructor(cb: () => void) {
          list.push(cb);
        }
        observe = (t: unknown) => {
          if (track) {
            observed.add(t);
          }
        };
        unobserve = (t: unknown) => {
          if (track) {
            observed.delete(t);
          }
        };
        disconnect = () => {
          if (track) {
            disconnected = true;
          }
        };
      };
    vi.stubGlobal("getComputedStyle", (n: FakeEl) => n.computed);
    vi.stubGlobal("ResizeObserver", makeObs(resizes, true));
    vi.stubGlobal("MutationObserver", makeObs(mutations, false));
    const scroller = new FakeEl(undefined, 824, "auto", "static", { top: 76, bottom: 900, height: 824 });
    const wrapper = new FakeEl(new FakeEl(scroller));
    const composer = new FakeEl(scroller, 0, "visible", "sticky", { top: 772, bottom: 900, height: 128 });
    try {
      const dispose = observeViewHeight(wrapper as unknown as HTMLElement);
      expect([wrapper.style.height, observed.has(composer)]).toEqual(["696px", true]);
      composer.rect = { top: 720, bottom: 900, height: 180 };
      resizes.forEach((cb) => cb());
      expect(wrapper.style.height).toBe("644px");
      scroller.children = scroller.children.filter((c) => c !== composer);
      mutations.forEach((cb) => cb());
      expect([wrapper.style.height, observed.has(composer)]).toEqual(["824px", false]);
      dispose();
      expect([disconnected, wrapper.style.height]).toEqual([true, ""]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
