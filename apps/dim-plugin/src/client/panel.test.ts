// @vitest-environment happy-dom
import type { EventDetail, TraceViewResult } from "@rivus/estela-core";
import { NoLogError, StaleError, type EstelaWorkspaceElement } from "@rivus/estela-web/embed";
import { describe, expect, it, vi } from "vite-plus/test";
import { mount, type PanelActivity, type PanelContext, type PanelEnvironment } from "./panel.ts";

const sampleView = (traceId = "s1:main:1"): TraceViewResult => ({
  kind: "full",
  traceId,
  bytes: 120,
  summary: { turns: 1, requests: 0, failedTools: 0 },
  trace: {
    schema: "estela",
    agent: "dim",
    session: { id: "s1" },
    capabilities: [],
    agents: [{ id: "dim" }],
    events: [
      {
        id: "ev-1",
        seq: 1,
        ts: 1000,
        kind: "user",
        source: { file: "dimcode.sqlite", offset: 0, length: 0, line: 1 },
        payload: { text: "hello" }
      }
    ],
    skipped: []
  }
});

const sampleEvent = (): EventDetail => ({
  id: "ev-1",
  seq: 1,
  ts: 1000,
  kind: "user",
  source: { file: "dimcode.sqlite", offset: 0, length: 0, line: 1 },
  payload: { text: "hello" },
  originalStatus: "available",
  original: { id: "ev-1" }
});

function mockContext(opts: {
  viewImpl?: (input: Record<string, unknown>) => Promise<unknown>;
  eventImpl?: (input: Record<string, unknown>) => Promise<unknown>;
  reportImpl?: (input: Record<string, unknown>) => Promise<unknown>;
}) {
  const controller = new AbortController();
  let envListener: ((env: PanelEnvironment) => void) | undefined;
  let stateListener: ((activity: PanelActivity) => void) | undefined;
  const stopEnv = vi.fn<() => void>();
  const stopState = vi.fn<() => void>();
  const context: PanelContext = {
    signal: controller.signal,
    environment: { sessionId: "s1", branchId: "main", theme: "dark", locale: "zh-CN" },
    observeEnvironment: (fn) => {
      envListener = fn;
      return stopEnv;
    },
    services: {
      session: {
        state: {
          observe: (fn) => {
            stateListener = fn;
            return stopState;
          }
        }
      }
    },
    methods: {
      "session.estela.view": opts.viewImpl ?? (async () => sampleView()),
      "session.estela.event": opts.eventImpl ?? (async () => sampleEvent()),
      "session.estela.report":
        opts.reportImpl ??
        (async () => ({
          filename: "estela-report-s1.html",
          html: "<html></html>",
          truncated: false,
          events: 1,
          total: 1
        }))
    }
  };
  return {
    context,
    controller,
    emitEnv: (e: PanelEnvironment) => envListener?.(e),
    emitState: (a: PanelActivity) => stateListener?.(a),
    stopEnv,
    stopState
  };
}

describe("dim panel mount", () => {
  it("mounts <estela-workspace>, syncs theme/locale, rebinds source on session/branch switch, and disposes", () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    const mock = mockContext({});
    const dispose = mount(root, mock.context);
    const el = root.querySelector("estela-workspace") as EstelaWorkspaceElement;
    expect(el).not.toBeNull();
    expect([el.getAttribute("data-theme"), el.getAttribute("lang")]).toEqual(["dark", "zh-CN"]);
    const initialSource = el.source;

    mock.emitEnv({ sessionId: "s1", branchId: "main", theme: "light", locale: "en-US" });
    expect([el.getAttribute("data-theme"), el.getAttribute("lang")]).toEqual(["light", "en"]);
    expect(el.source).toBe(initialSource);

    mock.emitEnv({ sessionId: "s1", branchId: "fork", theme: "light", locale: "en-US" });
    expect(el.source).not.toBe(initialSource);

    dispose();
    expect(mock.stopEnv).toHaveBeenCalledTimes(1);
    expect(root.childNodes.length).toBe(0);
  });

  it("wires open, unchanged refresh, event, error mapping with null message, and idle session.state updates", async () => {
    const viewImpl = vi
      .fn<(i: Record<string, unknown>) => Promise<unknown>>()
      .mockResolvedValueOnce(sampleView("t1"))
      .mockResolvedValueOnce({ unchanged: true, traceId: "t1" })
      .mockResolvedValueOnce(sampleView("t2"))
      .mockRejectedValueOnce({ code: "estela/no-log", message: null });
    const eventImpl = vi
      .fn<(i: Record<string, unknown>) => Promise<unknown>>()
      .mockResolvedValueOnce(sampleEvent())
      .mockRejectedValueOnce({ code: "estela/unknown-trace", message: null });
    const root = document.createElement("div").attachShadow({ mode: "open" });
    const mock = mockContext({ viewImpl, eventImpl });
    const dispose = mount(root, mock.context);
    const source = (root.querySelector("estela-workspace") as EstelaWorkspaceElement).source!;

    const opened = await source.open();
    expect(opened.traceId).toBe("t1");
    expect(await source.refresh!(opened)).toBeUndefined();
    expect((await source.refresh!(opened))?.traceId).toBe("t2");
    await expect(source.open()).rejects.toBeInstanceOf(NoLogError);
    expect((await source.event("t2", "ev-1")).originalStatus).toBe("available");
    await expect(source.event("t1", "ev-1")).rejects.toBeInstanceOf(StaleError);

    const onUpdate = vi.fn<() => void>();
    const stopSub = source.subscribe!(onUpdate);
    mock.emitState({ branch: { running: true, stopping: false }, sessionRunning: true });
    expect(onUpdate).not.toHaveBeenCalled();
    mock.emitState({ branch: { running: false, stopping: false }, sessionRunning: true });
    expect(onUpdate).toHaveBeenCalledTimes(1);
    mock.controller.abort();
    mock.emitState({ branch: { running: false, stopping: false }, sessionRunning: false });
    expect(onUpdate).toHaveBeenCalledTimes(1);
    stopSub();
    expect(mock.stopState).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("downloads report HTML and revokes blob URL after 1s", async () => {
    vi.useFakeTimers();
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:estela-test");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clicked: Array<{ download: string; href: string }> = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push({ download: this.download, href: this.href });
    });
    const reportImpl = vi.fn<(i: Record<string, unknown>) => Promise<unknown>>(async () => ({
      filename: "estela-report-s1.html",
      html: "<!doctype html><html><body>report</body></html>",
      truncated: true,
      events: 10,
      total: 12
    }));
    try {
      const root = document.createElement("div").attachShadow({ mode: "open" });
      const dispose = mount(root, mockContext({ reportImpl }).context);
      const meta = await (root.querySelector("estela-workspace") as EstelaWorkspaceElement).source!.exportReport!(
        "trace-abc",
        "zh-CN"
      );
      expect(reportImpl).toHaveBeenCalledWith({ traceId: "trace-abc", locale: "zh-CN" });
      expect(meta).toEqual({ filename: "estela-report-s1.html", truncated: true, events: 10, total: 12 });
      expect(clicked).toEqual([{ download: "estela-report-s1.html", href: "blob:estela-test" }]);
      expect(revokeUrl).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1_000);
      expect(revokeUrl).toHaveBeenCalledWith("blob:estela-test");
      dispose();
    } finally {
      clickSpy.mockRestore();
      createUrl.mockRestore();
      revokeUrl.mockRestore();
      vi.useRealTimers();
    }
  });
});
