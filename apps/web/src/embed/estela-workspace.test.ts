// @vitest-environment happy-dom
import type { ReportLocale, TraceViewResult } from "@rivus/estela-core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { applyLocale } from "@/i18n/locale.ts";
import { REPORT_ISSUE_URL } from "@/lib/event-text.ts";
import * as f from "../../test/support/fixtures.ts";
import { byId } from "../../test/support/mount.ts";
import { defineEstelaWorkspace, ESTELA_WORKSPACE_TAG, EstelaWorkspaceElement, NoLogError } from "./index.ts";
import type { WorkspaceReportResult, WorkspaceSource } from "./source.ts";
import { acquireSharedStyles, splitStylesheet, splitTopLevelRules } from "./stylesheet.ts";

const viewOf = (t = f.sample(), id = "t1", turns = 2, reqs = 2): TraceViewResult =>
  f.fullView(t, id, 1, { turns, requests: reqs });
function mountEl(source: WorkspaceSource, attrs: Record<string, string> = {}): EstelaWorkspaceElement {
  const el = document.createElement(ESTELA_WORKSPACE_TAG);
  if (!(el instanceof EstelaWorkspaceElement)) {
    throw new TypeError("not EstelaWorkspaceElement");
  }
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  el.source = source;
  document.body.append(el);
  return el;
}
const press = (target: Element, key: string, opts: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true, ...opts });
  target.dispatchEvent(e);
  return e.defaultPrevented;
};

beforeAll(() => defineEstelaWorkspace());
afterEach(() => {
  document.body.innerHTML = "";
  document.querySelectorAll("style[data-estela-shared]").forEach((s) => s.remove());
  delete document.documentElement.dataset.theme;
  document.documentElement.lang = "";
  applyLocale("en", document.createElement("div"));
});

describe("embed stylesheet and <estela-workspace>", () => {
  it("splits @property rules, ref-counts styles, and isolates chrome/theme/lang/`/` search", async () => {
    const css = '/*! h */\n@property --a{syntax:"*"}\n.bg{content:"@property --f{}"}\n@property-other{color:red}';
    expect(splitTopLevelRules(css).join("")).toBe(css);
    const split = splitStylesheet(css);
    expect([split.propertyCount, split.documentCss.length + split.shadowCss.length]).toEqual([1, css.length]);
    expect([split.shadowCss.includes("@property --a"), split.shadowCss.includes("@property-other")]).toEqual([
      false,
      true
    ]);
    expect(splitStylesheet("/* unclosed")).toEqual({ documentCss: "", shadowCss: "/* unclosed", propertyCount: 0 });

    const p = '@property --a{syntax:"*"}';
    const [r1, r2] = [acquireSharedStyles(document, p), acquireSharedStyles(document, p)];
    r1();
    r1();
    expect(document.querySelectorAll("style[data-estela-shared]")).toHaveLength(1);
    r2();
    acquireSharedStyles(document, "")();
    expect(document.querySelectorAll("style[data-estela-shared]")).toHaveLength(0);

    defineEstelaWorkspace();
    document.documentElement.dataset.theme = "host";
    document.documentElement.lang = "fr";
    const first = mountEl({ open: async () => viewOf(), event: f.noEv }, { "data-theme": "light", lang: "en" });
    const second = mountEl({ open: async () => viewOf(), event: f.noEv });
    await f.tick();
    const [s1, s2] = [first.shadowRoot!, second.shadowRoot!];
    expect([byId(s1, "ledger") !== null, s1.querySelectorAll('a[href^="#"]').length, byId(s1, "theme-switch")]).toEqual(
      [true, 0, null]
    );
    expect([document.documentElement.dataset.theme, document.documentElement.lang]).toEqual(["host", "fr"]);

    const ledger = s1.querySelector<HTMLElement>("[role=listbox]")!;
    ledger.focus();
    expect(press(ledger, "/", { ctrlKey: true })).toBe(false);
    expect([press(ledger, "/", { isComposing: true }), press(ledger, "f", { metaKey: true })]).toEqual([false, false]);
    expect(press(ledger, "/")).toBe(true);
    const input = s1.querySelector("input")!;
    expect([s1.activeElement === input, s2.querySelector("input"), press(input, "/")]).toEqual([true, null, false]);
    input.value = "first";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    expect([press(input, "Enter", { isComposing: true }), press(input, "Enter")]).toEqual([false, true]);
    expect(s1.querySelector("[role=tabpanel] mark")?.textContent).toBe("first");
    expect(press(input, "Escape")).toBe(true);
    expect([s1.activeElement === ledger, s2.querySelector("[role=tabpanel]")]).toEqual([true, null]);

    first.setAttribute("lang", "zh-CN");
    await f.tick();
    expect([first.lang, byId(s1, "embedded-header")!.textContent.includes("轮次")]).toEqual(["zh-CN", true]);
    first.setAttribute("lang", "de");
    await f.tick();
    expect([first.lang, document.documentElement.lang]).toEqual(["en", "fr"]);
    first.remove();
    second.remove();
    expect(document.querySelectorAll("style[data-estela-shared]")).toHaveLength(0);
  });

  it("handles loading, NoLogError, ErrorBoundary retry, open() race, live refresh, and exportReport", async () => {
    const gate = Promise.withResolvers<TraceViewResult>();
    const pend = mountEl({ open: () => gate.promise, event: f.noEv });
    await f.tick();
    expect(byId(pend.shadowRoot!, "loading")?.textContent).toContain("Loading…");
    gate.resolve(viewOf());
    await f.tick();
    expect(byId(pend.shadowRoot!, "ledger")).not.toBeNull();
    pend.remove();

    const noLog = mountEl({ open: () => f.reject(new NoLogError()), event: f.noEv });
    await f.tick();
    expect(byId(noLog.shadowRoot!, "no-log")?.textContent).toContain("no log on disk yet");
    noLog.remove();

    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    try {
      let calls = 0;
      const broken = f.sample();
      Object.defineProperty(broken, "events", {
        get: () => {
          throw new Error("render boom");
        }
      });
      const errEl = mountEl({
        open() {
          if (++calls === 1) {
            throw new Error("dsh: s.jsonl:1: unknown format generation: v99");
          }
          return Promise.resolve(calls === 2 ? viewOf(broken) : viewOf());
        },
        event: f.noEv
      });
      await f.tick();
      const hintLink = errEl.shadowRoot!.querySelector<HTMLAnchorElement>('[data-testid="unknown-format-hint"] a');
      expect(hintLink?.href).toBe(REPORT_ISSUE_URL);
      byId(errEl.shadowRoot!, "load-error")!.querySelector("button")!.click();
      await f.tick();
      expect(byId(errEl.shadowRoot!, "load-error")?.textContent).toContain("render boom");
      byId(errEl.shadowRoot!, "load-error")!.querySelector("button")!.click();
      await f.tick();
      expect([byId(errEl.shadowRoot!, "ledger") !== null, reload.mock.calls.length]).toEqual([true, 0]);
      errEl.remove();
    } finally {
      reload.mockRestore();
    }

    const [v1, v2] = [f.sample(), f.sample()];
    [v1.session.title, v2.session.title] = ["v1", "v2"];
    const resolvers: ((v: TraceViewResult) => void)[] = [];
    const race = mountEl({ open: () => new Promise((r) => resolvers.push(r)), event: f.noEv });
    await f.tick();
    race.remove();
    document.body.append(race);
    await f.tick();
    resolvers[1]!(viewOf(v2, "trace-v2"));
    await f.tick();
    resolvers[0]!(viewOf(v1, "trace-v1"));
    await f.tick();
    expect(byId(race.shadowRoot!, "embedded-header")?.getAttribute("aria-label")).toBe("v2");
    race.remove();

    const base = f.sample();
    let attempt = 0;
    const exportReport = vi.fn<(traceId: string, locale: ReportLocale) => Promise<WorkspaceReportResult>>(async () => {
      if (++attempt === 1) {
        throw new Error("snapshot changed");
      }
      return { filename: "estela-report-v2.html", truncated: true, events: 2000, total: 2500 };
    });
    const r3 = f.event({ id: "r3", seq: base.events.length, ts: 9000, kind: "request", payload: {} });
    const statefulSource: WorkspaceSource & { step: number; subs: number; unsubs: number; emit?: () => void } = {
      step: 0,
      subs: 0,
      unsubs: 0,
      async open() {
        return viewOf(base, "t-1");
      },
      async refresh(cur: TraceViewResult) {
        return this.step === 0
          ? undefined
          : f.appendOf(base, cur.revision ?? 1, (cur.revision ?? 1) + 1, [r3], "t-2", { turns: 2, requests: 3 });
      },
      event: f.noEv,
      subscribe(fn: () => void) {
        this.subs += 1;
        this.emit = fn;
        return () => {
          this.unsubs += 1;
          if (this.emit === fn) {
            this.emit = undefined;
          }
        };
      },
      exportReport
    };
    const liveEl = mountEl(statefulSource, { lang: "zh-CN" });
    await f.tick();
    const sh = liveEl.shadowRoot!;
    const ledger = byId(sh, "ledger")!;
    const expBtn = byId(sh, "export-report")!;
    expect([statefulSource.subs, expBtn.textContent.includes("导出报告")]).toEqual([1, true]);
    expBtn.click();
    await f.tick();
    expect(byId(sh, "export-report-error")?.textContent).toContain("snapshot changed");
    statefulSource.step = 1;
    statefulSource.emit!();
    await f.tick();
    expect([byId(sh, "ledger") === ledger, sh.textContent.includes("3")]).toEqual([true, true]);
    expBtn.click();
    await f.tick();
    expect(exportReport).toHaveBeenNthCalledWith(1, "t-1", "zh-CN");
    expect(exportReport).toHaveBeenNthCalledWith(2, "t-2", "zh-CN");
    expect(byId(sh, "export-report-status")?.textContent).toContain("estela-report-v2.html");
    liveEl.remove();
    expect(statefulSource.unsubs).toBe(1);
  });
});
