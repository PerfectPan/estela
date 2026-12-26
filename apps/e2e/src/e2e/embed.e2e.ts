import type { Page } from "@playwright/test";
import { readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import {
  activePanel,
  assertCdS1AcrossCompaction,
  assertS7AfterCompaction,
  buildReportFile,
  ctx,
  expect,
  selectRequest,
  test
} from "./harness.ts";

declare global {
  interface Window {
    __embed?: {
      openCalls: () => number;
      eventCalls: () => number;
      eventTraceIds: () => string[];
      resolveOpen: () => void;
      sameRefs: () => boolean;
      set: (theme?: "dark" | "light", lang?: string) => void;
      disconnect: () => void;
    };
  }
}

const sessions = ctx.homes.main;
let embedBundle: Promise<string> | undefined;

// Host page with conflicting :root tokens, inherited body styles, foreign html attrs, and sibling chrome.
const HOST_HTML = `<!DOCTYPE html><html lang="fr" data-theme="host-page"><head><meta charset="UTF-8"/><style>
:root{--background:#ffe0f0;--foreground:#1a0033;--muted:#eee;--border:#f0f;--ring:#0ff;--radius:24px;--font-sans:"Georgia",serif;--font-mono:"Courier New",monospace;--color-background:#ffe0f0;--color-foreground:#1a0033;--kind-request:#f00}
html,body{height:100%;margin:0}body{display:flex;flex-direction:column;background:#ffe0f0;white-space:pre-wrap;letter-spacing:.05em;text-transform:uppercase;color:#f0f;font-style:italic}
#host-chrome{flex:0 0 auto;padding:4px 12px;font:12px/1.4 sans-serif;color:#111;background:#f5f5f5;border-bottom:1px solid #ccc;text-transform:none;font-style:normal;letter-spacing:normal}#host-stage{flex:1 1 auto;min-height:0}
</style></head><body><header id="host-chrome" data-testid="host-chrome">Host page chrome</header><div id="host-stage"><estela-workspace id="ws"></estela-workspace></div><script type="module">
import { defineEstelaWorkspace } from '/embed.js'; defineEstelaWorkspace()
const p = new URLSearchParams(location.search), mode = p.get('mode') || 'ready', rpt = await (await fetch('/fixture.json')).json()
const full = new Map(rpt.events.map(i => [i.id, i])), view = new Map(rpt.trace.events.map(i => [i.id, i])), el = document.getElementById('ws')
el.setAttribute('data-theme', p.get('theme') || 'dark'); el.setAttribute('lang', p.get('lang') || 'en')
let openCalls = 0, eventCalls = 0, tid = '', pending = null; const tids = []
const viewFor = c => ({ kind: 'full', traceId: (tid = 'embed-trace-' + c), trace: rpt.trace, summary: rpt.summary, bytes: 1024 })
const source = {
  open: () => { const c = ++openCalls; if (mode === 'throw') throw new Error('channel exploded'); return mode === 'slow' && c === 1 ? new Promise(r => (pending = () => r(viewFor(c)))) : Promise.resolve(viewFor(c)) },
  async event(traceId, id) {
    eventCalls++; tids.push(traceId); if (traceId !== tid) throw new Error('unexpected traceId ' + traceId)
    if (mode === 'event-fail' && openCalls === 1) throw new Error('transport closed')
    const f = full.get(id); if (f) return f; const s = view.get(id); if (!s) throw new Error('unknown event ' + id)
    return { ...s, originalStatus: 'unavailable', reason: 'not in fixture' }
  },
}
window.__embed = {
  openCalls: () => openCalls, eventCalls: () => eventCalls, eventTraceIds: () => [...tids],
  resolveOpen: () => { const r = pending; pending = null; r?.() },
  sameRefs: () => document.getElementById('ws') === el && document.getElementById('ws')?.source === source,
  set: (t, l) => { if (t) el.setAttribute('data-theme', t); if (l) el.setAttribute('lang', l) }, disconnect: () => el.remove(),
}
el.source = source
</script></body></html>`;

type OpenOpts = { mode?: "ready" | "slow" | "throw" | "event-fail"; theme?: "dark" | "light"; lang?: string };
type OpenFn = (page: Page, opts?: OpenOpts) => Promise<{ url: string; navs: () => number }>;

async function withEmbedHost(sessionPath: string, slug: string, run: (open: OpenFn) => Promise<void>) {
  const dir = join(ctx.root, `embed-fixture-${slug}`);
  let reportJson: string;
  try {
    const html = await readFile(await buildReportFile(sessionPath, dir), "utf8");
    const m = /<script\b[^>]*id="report-trace"[^>]*>([\s\S]*?)<\/script>/.exec(html);
    if (!m?.[1]) {
      throw new Error(`report-trace missing from ${dir}/index.html`);
    }
    reportJson = m[1];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  embedBundle ??= readFile(join(ctx.repo, "apps/web/dist-embed/index.js"), "utf8");
  const routes: Record<string, [string, string]> = {
    "/embed.js": ["text/javascript; charset=utf-8", await embedBundle],
    "/fixture.json": ["application/json; charset=utf-8", reportJson]
  };
  const server = createServer((req, res) => {
    const [type, body] = routes[new URL(req.url ?? "/", "http://127.0.0.1").pathname] ?? [
      "text/html; charset=utf-8",
      HOST_HTML
    ];
    res.writeHead(200, { "content-type": type }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("failed to bind loopback port");
  }
  try {
    await run(async (page, opts = {}) => {
      let navs = 0;
      page.on("framenavigated", (f) => {
        if (f === page.mainFrame()) {
          navs += 1;
        }
      });
      const q = new URLSearchParams({
        mode: opts.mode ?? "ready",
        theme: opts.theme ?? "dark",
        lang: opts.lang ?? "en"
      });
      const url = `http://127.0.0.1:${addr.port}/host/session?${q.toString()}#host-anchor`;
      await page.goto(url);
      return { url, navs: () => navs };
    });
  } finally {
    await new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
  }
}

test("DSH-2, DSH-6, DSH-7, DSH-11: embedded workspace isolation, Model saw, Compare, retry, find, and bottlenecks", async ({
  page
}) => {
  await withEmbedHost(sessions.claudeRising, "rising", async (open) => {
    const ws = page.locator("#ws");
    const opened = await open(page, { theme: "dark", lang: "en" });
    await expect(ws.getByTestId("ledger")).toBeVisible();
    for (const sel of ["nav", "h1", 'a[href^="#"]', "[data-testid=theme-switch]", "[data-testid=export-report]"]) {
      await expect(ws.locator(sel)).toHaveCount(0);
    }
    await assertS7AfterCompaction(page);
    await assertCdS1AcrossCompaction(page);
    await expect(page).toHaveURL(/#host-anchor$/);

    const dark = await page.evaluate(() => {
      const [s, d] = [getComputedStyle(document.getElementById("ws")!), document.documentElement];
      const shared = document.querySelectorAll("style[data-estela-shared]").length;
      return [d.lang, d.dataset.theme, s.backgroundColor, s.color, s.textTransform, shared];
    });
    expect(dark).toEqual(["fr", "host-page", "rgb(13, 16, 19)", "rgb(230, 233, 236)", "none", 1]);
    await page.evaluate(() => window.__embed!.set("light", "zh-CN"));
    await expect(ws.getByRole("tab", { name: "模型所见" })).toBeVisible();
    const light = await page.evaluate(() => {
      const el = document.getElementById("ws")!;
      el.style.setProperty("--estela-host-bg", "rgb(255, 255, 255)");
      const adopted = getComputedStyle(el).backgroundColor;
      el.style.removeProperty("--estela-host-bg");
      return [getComputedStyle(el).backgroundColor, adopted];
    });
    expect(light).toEqual(["rgb(251, 250, 248)", "rgb(255, 255, 255)"]);
    await ws.getByTestId("jump-to").focus();
    await page.keyboard.press("Control+k");
    expect(
      await page.evaluate(() => document.getElementById("ws")?.shadowRoot?.activeElement?.getAttribute("data-testid"))
    ).toBe("ledger");
    await page.evaluate(() => window.__embed!.disconnect());
    await expect.poll(() => page.evaluate(() => document.querySelectorAll("style[data-estela-shared]").length)).toBe(0);
    expect(opened.navs()).toBe(1);

    await open(page, { mode: "throw" });
    await expect(ws.getByTestId("load-error")).toContainText("channel exploded");
    await expect(page.getByTestId("host-chrome")).toHaveText("Host page chrome");

    const evFail = await open(page, { mode: "event-fail" });
    const openRaw = async () => {
      await selectRequest(page, "600 in");
      await ws.getByRole("tab", { name: "Raw" }).click();
    };
    await openRaw();
    await expect(ws.getByTestId("load-error")).toContainText("transport closed");
    await ws.getByRole("button", { name: "Try again" }).click();
    await openRaw();
    await expect(activePanel(page)).toContainText('"type"');
    const st = await page.evaluate(() => [
      window.__embed!.openCalls(),
      window.__embed!.eventTraceIds().at(-1),
      window.__embed!.sameRefs()
    ]);
    expect(st).toEqual([2, "embed-trace-2", true]);
    expect(evFail.navs()).toBe(1);

    await open(page, { mode: "slow" });
    await expect(ws.getByRole("progressbar", { name: "Opening session" })).not.toHaveAttribute("aria-valuenow");
    await page.evaluate(() => window.__embed!.resolveOpen());
    await expect(ws.getByTestId("ledger")).toBeVisible();
  });

  await withEmbedHost(sessions.claudePlain, "plain", async (open) => {
    const opened = await open(page);
    const ws = page.locator("#ws");
    await page.evaluate(() => {
      document
        .querySelector("#host-chrome")!
        .append(Object.assign(document.createElement("input"), { id: "composer" }));
      document.addEventListener("keydown", (e) => {
        if (["/", "Enter", "Escape"].includes(e.key)) {
          document.body.dataset.hostKeys = (document.body.dataset.hostKeys ?? "") + e.key;
        }
      });
    });
    await page.locator("#composer").press("/");
    await expect(ws.getByRole("searchbox")).toHaveCount(0);
    await ws.getByTestId("ledger").press("/");
    const find = ws.getByRole("searchbox", { name: "Find in session" });
    await find.fill("1 FAILED");
    await find.press("Enter");
    await expect(activePanel(page).locator("mark")).toHaveText("1 failed");
    await page.evaluate(() => window.__embed!.set(undefined, "zh-CN"));
    await ws.getByRole("searchbox", { name: "在会话中查找" }).press("Escape");
    await expect(page.locator("body")).toHaveAttribute("data-host-keys", "/");
    expect(page.url()).toBe(opened.url);
    await page.setViewportSize({ width: 840, height: 680 });
    await ws.getByRole("button", { name: "瓶颈分析" }).click();
    const panel = ws.getByRole("region", { name: "瓶颈分析" });
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.getByTitle("Bash 的首次失败结果").click();
    await expect(activePanel(page)).toContainText("1 failed");
    expect(await page.evaluate(() => window.__embed!.eventCalls())).toBe(0);
    expect(opened.navs()).toBe(1);

    await page.evaluate(() => window.__embed!.set(undefined, "en"));
    await page.setViewportSize({ width: 420, height: 820 });
    const split = ws.getByTestId("workspace-split");
    const ledger = ws.getByTestId("ledger");
    const inspector = ws.getByTestId("inspector");
    const closeBtn = ws.getByRole("button", { name: "Close inspector" });
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
    }
    await expect(inspector).toContainText("Select an event to inspect it.");
    const compactLedger = await ledger.boundingBox();
    const compactInspector = await inspector.boundingBox();
    expect(compactLedger).not.toBeNull();
    expect(compactInspector).not.toBeNull();
    expect(compactLedger!.y + compactLedger!.height).toBeLessThanOrEqual(compactInspector!.y + 2);
    expect(compactLedger!.width).toBeGreaterThanOrEqual(400);
    expect(compactInspector!.height).toBeLessThan(60);

    await ws.locator('[role="option"][data-row-type="event"]').filter({ hasText: "REQUEST" }).first().click();
    await expect(closeBtn).toBeVisible();
    const expandedInspector = await inspector.boundingBox();
    expect(expandedInspector).not.toBeNull();
    expect(expandedInspector!.height).toBeGreaterThanOrEqual(200);
    expect(await split.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const rawTab = ws.getByRole("tab", { name: "Raw" });
    await rawTab.scrollIntoViewIfNeeded();
    await expect(rawTab).toBeVisible();

    await closeBtn.click();
    const closedInspector = await inspector.boundingBox();
    expect(closedInspector).not.toBeNull();
    expect(closedInspector!.height).toBeLessThan(60);
  });
});
