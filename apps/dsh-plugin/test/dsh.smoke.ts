import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import * as z from "zod/mini";
import { CHANNEL, DSH_VERSION } from "../src/contract/channel.ts";
import * as vc from "../src/contract/view-codec.ts";
import * as H from "./dsh-harness.ts";
import * as S from "./seed-session.mjs";

const TARGET_DSH = process.env.ESTELA_DSH_VERSION || DSH_VERSION;
const SECRET = "sk-dshreportsecret123456";
const STALL_MS = 250;
const BUDGET = 12 * 1000 * 1000;
const rpcEnv = z.object({ result: z.object({ ok: z.boolean(), value: z.optional(z.unknown()) }) });
const openVal = z.object({ traceId: z.string() });
const renameSchema = z.object({ title: z.string(), seq: z.number() });
const profilePkg = z.object({
  dependencies: z.optional(z.record(z.string(), z.string())),
  dsh: z.object({ profile: z.object({ bundles: z.array(z.string()) }) })
});
const rawTool = z.looseObject({
  type: z.literal("tool/result"),
  data: z.looseObject({
    message: z.looseObject({
      toolCallId: z.string(),
      content: z.array(z.looseObject({ type: z.string(), text: z.optional(z.string()) }))
    })
  })
});

const vis = (l: Locator) => l.waitFor({ state: "visible" });
const parseOk = (res: H.HttpResponse): unknown => {
  expect(res.status).toBe(200);
  const env = z.parse(rpcEnv, JSON.parse(res.text));
  expect(env.result.ok).toBe(true);
  return env.result.value;
};
const openIdOf = (res: H.HttpResponse) => z.parse(openVal, parseOk(res)).traceId;
const cookieOf = async (ctx: BrowserContext) => (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
const collectErrors = (page: Page) => {
  const errs: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") {
      errs.push(m.text());
    }
  });
  page.on("pageerror", (e) => errs.push(e.message));
  return errs;
};
const htmlAttrs = (page: Page) =>
  page.evaluate(() => ["lang", "data-theme", "style"].map((a) => document.documentElement.getAttribute(a)));
const makeDirs = async (base: string) => {
  const dirs = ["dsh-home", "fake-home", "workspace"].map((s) => join(base, s)) as [string, string, string];
  await Promise.all(dirs.map((d) => fs.mkdir(d, { recursive: true })));
  return dirs;
};

async function assertNoPlugin(dshHome: string) {
  expect(existsSync(join(dshHome, "profiles/web/node_modules/@rivus/dsh-estela"))).toBe(false);
  const p = join(dshHome, "profiles/web/package.json");
  if (existsSync(p)) {
    const pkg = z.parse(profilePkg, JSON.parse(await fs.readFile(p, "utf8")));
    expect(pkg.dependencies?.["@rivus/dsh-estela"]).toBeUndefined();
    expect(pkg.dsh.profile.bundles).not.toContain("@rivus/dsh-estela");
  }
}

async function readGeo(page: Page) {
  return page.evaluate(() => {
    const el = document.querySelector("estela-workspace");
    const sr = el?.shadowRoot;
    const has = (s: string) => sr?.querySelector(s) !== null;
    const ledger = sr?.querySelector('[data-testid="ledger"]') ?? null;
    const metric = (re: RegExp) =>
      Array.from(sr?.querySelectorAll("section dl > div") ?? [])
        .find((d) => re.test(d.querySelector("dt")?.textContent.trim() ?? ""))
        ?.querySelector("dd")
        ?.textContent.trim() ?? null;
    let sc = el?.parentElement ?? null;
    while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) {
      sc = sc.parentElement;
    }
    const tb = sc?.querySelector('[role="textbox"], [contenteditable="true"]') ?? null;
    const isC = (c: Element) =>
      !c.contains(el) && (c.contains(tb) || /sticky|fixed/.test(getComputedStyle(c).position));
    const comp = sc ? (Array.from(sc.children).find(isC) ?? null) : null;
    const [eR, cR] = [el?.getBoundingClientRect(), comp?.getBoundingClientRect()];
    const sels = [
      "nav",
      "h1",
      '[data-testid="embedded-header"]',
      '[data-testid="view-notice"]',
      '[data-testid="jump-to"]',
      '[data-testid="timeline-plot"]',
      '[data-testid="inspector"]',
      '[data-testid="load-error"]'
    ];
    const flags = sels.map(has);
    const nums = [
      ledger ? ledger.querySelectorAll("[role=listitem]").length : 0,
      ledger?.scrollHeight ?? 0,
      ledger?.clientHeight ?? 0
    ] as [number, number, number];
    const counts = [metric(/^(Turns?|轮次)$/i), metric(/^(Requests?|请求)$/i)] as [string | null, string | null];
    const look = [
      el?.getAttribute("data-theme") ?? null,
      el?.getAttribute("lang") ?? null,
      el ? getComputedStyle(el).backgroundColor : null,
      getComputedStyle(document.body).backgroundColor
    ] as [string | null, string | null, string | null, string];
    const html = ["lang", "data-theme", "style"].map((a) => document.documentElement.getAttribute(a));
    const rnd = (v: number | undefined) => (v === undefined ? null : Math.round(v));
    const box = [sc ? sc.clientHeight : null, rnd(eR?.bottom), rnd(eR?.height), rnd(cR?.top), rnd(cR?.height)];
    return { text: sr?.textContent ?? "", flags, ledger: ledger !== null, nums, counts, look, html, box };
  });
}
type Geo = Awaited<ReturnType<typeof readGeo>>;

function assertBounds(g: Geo) {
  const [scH, elB, elH, cTop, cH] = g.box;
  expect(g.box.every((v) => v !== null)).toBe(true);
  expect(elB!).toBeLessThanOrEqual(cTop! + 1);
  expect(elH!).toBeGreaterThanOrEqual(scH! - cH! - 8);
}

async function measureColdStall(port: number, sessionId: string, cookie: string) {
  const list = async () => {
    const r = await H.rpcPost(port, "/api", "session/list", { args: { _request: {} } }, { cookie });
    parseOk(r);
    return r.ms;
  };
  const base = Math.min(await list(), await list(), await list());
  const traceId = openIdOf(await H.rpcPost(port, CHANNEL, "session/open", { sessionId }, { cookie }));
  let done = false;
  const probes: number[] = [];
  const load = H.rpcPost(port, CHANNEL, "trace/view", { traceId }, { cookie }).finally(() => void (done = true));
  const loop = async () => {
    do {
      probes.push(await list());
    } while (!done);
  };
  const [viewRes] = await Promise.all([load, loop(), loop()]);
  const view = await vc.decodeTraceView(parseOk(viewRes));
  expect(view.trace.events.length >= 5_000 && probes.length >= 2).toBe(true);
  const [wireBytes, viewBytes] = [
    Buffer.byteLength(viewRes.text, "utf8"),
    Buffer.byteLength(JSON.stringify(view), "utf8")
  ];
  const stallMs = Math.max(0, Math.max(...probes) - base);
  return { traceId, view, base, stallMs, probes: probes.length, wireBytes, viewBytes };
}

async function verifyReportExport(browser: Browser, page: Page, dlDir: string, fakeHome: string, cleanDirs: string[]) {
  const btn = page.locator('estela-workspace [data-testid="export-report"]');
  await vis(btn);
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), btn.click()]);
  const filename = dl.suggestedFilename();
  expect(filename).toMatch(/^estela-report-[A-Za-z0-9_-]+\.html$/);
  const statusEl = page.locator('estela-workspace [data-testid="export-report-status"]');
  await vis(statusEl);
  expect((await statusEl.textContent()) ?? "").toContain(filename);
  const saved = join(dlDir, filename);
  await dl.saveAs(saved);
  const html = await fs.readFile(saved, "utf8");
  const must = ["~/projects/app", "default-src 'none'", "script-src 'sha256-", "connect-src 'none'", "base-uri 'none'"];
  expect(must.every((s) => html.includes(s))).toBe(true);
  expect([fakeHome, SECRET, "@font-face"].some((b) => html.includes(b)) || /\.woff2?\b/i.test(html)).toBe(false);
  for (const dir of cleanDirs) {
    expect(
      (await fs.readdir(dir)).filter((n) => n.startsWith("estela-report-")),
      dir
    ).toEqual([]);
  }
  const ctx = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    locale: "en-US",
    colorScheme: "light"
  });
  const rp = await ctx.newPage();
  rp.setDefaultTimeout(15_000);
  const errs = collectErrors(rp);
  try {
    await rp.goto(pathToFileURL(saved).href, { waitUntil: "load" });
    for (const id of ["report-banner", "timeline-plot", "ledger"]) {
      await vis(rp.getByTestId(id));
    }
    const text = (await rp.locator("#app").textContent()) ?? "";
    const hasRows = (await rp.locator('[data-testid="ledger"] [role=listitem]').count()) > 0;
    expect(hasRows && text.includes("~/projects/app") && !text.includes(fakeHome) && !text.includes(SECRET)).toBe(true);
    const before = await rp.evaluate(() => document.documentElement.dataset.theme ?? "");
    await rp.getByTestId("theme-switch").click();
    await rp.getByTestId("theme-switch").click();
    const after = await rp.evaluate(() => document.documentElement.dataset.theme ?? "");
    expect(after !== "" && after !== before).toBe(true);
    await rp.getByTestId("language-switch").click();
    const banner = (await rp.getByTestId("report-banner").textContent()) ?? "";
    const lang = await rp.evaluate(() => document.documentElement.lang);
    expect([lang, banner.includes("静态报告"), errs]).toEqual(["zh-CN", true, []]);
  } finally {
    await ctx.close();
  }
}

describe("@rivus/dsh-estela smoke on dsh web", () => {
  const tracker = new H.ProcessTracker();
  let [rootTmp, dshBin, tarball, dshHome, fakeHome, workspace] = ["", "", "", "", "", ""];
  let browser: Browser | undefined;
  let activeDsh: H.RunningDsh | undefined;
  let mockLlm: H.MockAnthropicServer | undefined;
  let mainEnv: Record<string, string> = {};
  let primary: S.SeededSession | undefined;
  const pluginCli = (args: string[], env = mainEnv) =>
    H.runDshCli(dshBin, ["plugin", "--profile", "web", ...args], env, tracker);
  const restartDsh = async (before?: () => Promise<void> | void) => {
    await activeDsh?.stop();
    activeDsh = undefined;
    await before?.();
    return (activeDsh = await H.startDshWeb(dshBin, mainEnv, tracker));
  };

  beforeAll(async () => {
    rootTmp = await fs.mkdtemp(join(tmpdir(), "estela-dsh-smoke-"));
    [dshHome, fakeHome, workspace] = await makeDirs(rootTmp);
    const sample = join(workspace, "hello.txt");
    await fs.writeFile(sample, "HELLO_FROM_DSH9_TOOL_EXECUTION\n", "utf8");
    mockLlm = await H.startMockAnthropicServer(sample);
    const llmEnv = {
      DEEPSEEK_API_KEY: "sk-mock-estela-dsh9-smoke-key",
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${mockLlm.port}`
    };
    mainEnv = H.createDshEnv(dshHome, fakeHome, llmEnv);
    const prep = await H.prepareDshSession({
      rootTmp,
      version: TARGET_DSH,
      env: mainEnv,
      tracker,
      onBrowser: (b) => void (browser = b)
    });
    [dshBin, tarball] = [prep.dshBin, prep.tarball];
    const userText = `inspect secret path ${fakeHome}/projects/app with ${SECRET}`;
    primary = S.seedSession({ home: dshHome, cwd: workspace, title: "Estela primary smoke", userText });
    activeDsh = await H.startDshWeb(dshBin, mainEnv, tracker);
  });

  afterAll(async () => {
    activeDsh = undefined;
    await browser?.close();
    browser = undefined;
    await tracker.cleanupAll();
    await mockLlm?.close();
    mockLlm = undefined;
    if (rootTmp && process.env.ESTELA_SMOKE_KEEP !== "1") {
      await fs.rm(rootTmp, { recursive: true, force: true });
    }
  });

  it("DSH-1, DSH-2, DSH-3, DSH-10, DSH-14: renders workspace, redacts home/tokens, bounds height, exports report, and enforces admission", async () => {
    await H.withDshPage(browser!, activeDsh!.url, async (page, ctx) => {
      const errs = collectErrors(page);
      const ws = page.locator("estela-workspace");
      await page
        .getByRole("button", { name: /new session/i })
        .first()
        .click();
      const composer = page.locator('[role=textbox], [contenteditable="true"]').first();
      await vis(composer);
      expect(await page.locator("[role=tab]").count()).toBe(0);
      await composer.click();
      await page.keyboard.type("/");
      const slash = page.locator("[role=listbox]").first();
      await vis(slash);
      const opts = await slash.locator("[role=option]").allTextContents();
      expect(opts.some((t) => /compact|goal|feedback/i.test(t)) && !opts.some((t) => /estela/i.test(t))).toBe(true);
      await page.keyboard.press("Escape");

      const tabs = await H.openSidebarSession(page, primary!.id, { selectEstela: true });
      expect(tabs).toEqual(expect.arrayContaining(["Chat", "Trajectory", "Estela"]));
      expect(tabs.indexOf("Estela")).toBeGreaterThan(tabs.indexOf("Trajectory"));
      const g = await readGeo(page);
      // flags: [nav, h1, header, notice, jump, timeline, inspector, error]
      expect([g.flags[0], g.flags[1], g.flags[2], g.flags[4]]).toEqual([false, false, true, true]);
      expect([g.flags[5], g.ledger, g.flags[6], g.flags[7], g.html[1], g.look[2]]).toEqual([
        true,
        true,
        true,
        false,
        null,
        g.look[3]
      ]);
      expect(g.text.includes("Export report") && g.text.includes("~/projects/app")).toBe(true);
      expect(g.text.includes(fakeHome) || g.text.includes(SECRET)).toBe(false);
      assertBounds(g);

      const focused = () =>
        page.evaluate(() =>
          document.querySelector("estela-workspace")?.shadowRoot?.activeElement?.getAttribute("data-testid")
        );
      await ws.locator('[data-testid="jump-to"]').click();
      expect(await focused()).toBe("ledger");
      await ws.locator('[data-testid="jump-to"]').focus();
      await page.keyboard.press("Control+k");
      expect(await focused()).toBe("ledger");
      await page.keyboard.press("/");
      const search = ws.getByRole("searchbox");
      await search.fill("~/PROJECTS/APP");
      await search.press("Enter");
      expect(await ws.getByRole("tabpanel").locator("mark").innerText()).toBe("~/projects/app");
      await search.press("Escape");
      expect(await focused()).toBe("ledger");
      const bn = ws.getByRole("button", { name: "Bottlenecks" });
      await bn.click();
      await ws.getByRole("region", { name: "Bottlenecks" }).getByTitle("Largest visible output from read").click();
      expect(await ws.getByRole("tabpanel").innerText()).toContain("ok");
      assertBounds(await readGeo(page));
      await bn.click();

      const ledgerOpts = ws.locator('[data-testid="ledger"] [role=listitem]');
      await ledgerOpts.nth(1).click();
      const insp = ws.locator('[data-testid="inspector"]');
      const inspTabs = insp.locator("[role=tab]");
      await inspTabs.first().waitFor();
      expect((await inspTabs.allTextContents()).join(" ")).toMatch(/Input.*Output.*Model saw.*Compare.*Raw/);
      const row = ledgerOpts.filter({ hasText: "~/projects/app", hasNot: page.locator('[data-testid="turn-totals"]') });
      await row.first().click();
      await inspTabs.filter({ hasText: "Raw" }).first().click();
      await expect.poll(async () => (await insp.textContent()) ?? "", { timeout: 10_000 }).toContain("~/projects/app");
      expect([((await insp.textContent()) ?? "").includes(fakeHome), errs]).toEqual([false, []]);

      const [cookie, port, openP] = [await cookieOf(ctx), activeDsh!.port, { sessionId: primary!.id }];
      const rpc = (ep: string, p: unknown, o?: { cookie?: string; headers?: Record<string, string> }) =>
        H.rpcPost(port, CHANNEL, ep, p, o);
      expect((await rpc("session/open", openP)).status).toBe(401);
      const badOrg = await rpc("session/open", openP, { cookie, headers: { origin: "http://evil.example" } });
      expect(badOrg.status).toBe(403);
      const okOrg = await rpc("session/open", openP, { cookie, headers: { origin: `http://127.0.0.1:${port}` } });
      const traceId = openIdOf(okOrg);
      const view = await vc.decodeTraceView(parseOk(await rpc("trace/view", { traceId }, { cookie })));
      expect(JSON.stringify(view)).not.toContain(fakeHome);
      const secretEv = view.trace.events.find((e) => JSON.stringify(e).includes("~/projects/app"))!;
      const evVal = parseOk(await rpc("trace/event", { traceId, id: secretEv.id }, { cookie }));
      const evJson = JSON.stringify(await vc.decodeEventDetail(evVal));
      expect(evJson.includes("~/projects/app") && !evJson.includes(fakeHome)).toBe(true);

      const dlDir = join(rootTmp, "downloads");
      await fs.mkdir(dlDir, { recursive: true });
      await verifyReportExport(browser!, page, dlDir, fakeHome, [workspace, fakeHome, dshHome, process.cwd()]);
    });
  });

  it("DSH-6: contains transport failure inside Estela View and recovers via Try again without remounting", async () => {
    await H.withDshPage(browser!, activeDsh!.url, async (page) => {
      const tab = (name: string) => page.getByRole("tab", { name });
      await H.openSidebarSession(page, primary!.id);
      await page.route("**/estela/**", (r) => r.abort("failed"));
      await tab("Estela").click();
      await vis(page.locator('estela-workspace [data-testid="load-error"]'));
      const retry = page.getByRole("button", { name: "Try again" });
      await vis(retry);
      await tab("Trajectory").click();
      const traj = page.locator("[data-conversation-composer-overlay]").first();
      await vis(traj);
      await expect
        .poll(async () => (await traj.textContent()) ?? "", { timeout: 10_000 })
        .toContain("inspect secret path");
      await tab("Estela").click();
      await vis(retry);
      await page.evaluate(() =>
        document.querySelector("estela-workspace")?.setAttribute("data-smoke-instance", "kept")
      );
      await page.unroute("**/estela/**");
      await retry.click();
      await vis(page.getByTestId("ledger"));
      const tag = await page.evaluate(() =>
        document.querySelector("estela-workspace")?.getAttribute("data-smoke-instance")
      );
      expect([tag, await page.locator('estela-workspace [data-testid="load-error"]').count()]).toEqual(["kept", 0]);
    });
  });

  it("DSH-9: streams live turn with zero idle polling, worker deltas, Pause/Resume, and reload persistence", async () => {
    const marker = "DSH9_APPENDED_MARKER_TEXT";
    await H.withDshPage(browser!, activeDsh!.url, async (page, ctx) => {
      const [rpcs, errs] = [[] as string[], collectErrors(page)];
      page.on("request", (req) => {
        const ep = /\/estela\/(.+?)(?:\?|$)/.exec(req.url())?.[1];
        if (ep) {
          rpcs.push(ep);
        }
      });
      await H.openSidebarSession(page, primary!.id, { selectEstela: true });
      const toggle = page.locator('estela-workspace [data-testid="follow-toggle"]');
      const header = page.locator('estela-workspace [data-testid="embedded-header"]');
      await Promise.all([vis(toggle), vis(header)]);
      expect([await toggle.getAttribute("data-state"), await header.getAttribute("aria-label")]).toEqual([
        "live",
        "Estela primary smoke"
      ]);

      const poll = <T>(fn: (g: Geo) => T, timeout = 10_000) =>
        expect.poll(async () => fn(await readGeo(page)), { timeout });
      const b = await readGeo(page);
      expect([b.flags[7], b.counts[0], b.counts[1], b.text.includes(marker)]).toEqual([false, "2", "2", false]);
      const scrollBottom = (mark = false) =>
        page.evaluate((m) => {
          const ws = document.querySelector("estela-workspace");
          if (m) {
            ws?.setAttribute("data-live-instance", "kept");
          }
          const l = ws?.shadowRoot?.querySelector('[data-testid="ledger"]');
          if (l) {
            l.scrollTop = l.scrollHeight;
          }
        }, mark);
      await scrollBottom(true);

      const [cookie, port] = [await cookieOf(ctx), activeDsh!.port];
      const api = (ep: string, request: Record<string, unknown>) =>
        H.rpcPost(port, "/api", ep, { args: { request } }, { cookie });
      const est = (ep: string, payload: Record<string, unknown>) => H.rpcPost(port, CHANNEL, ep, payload, { cookie });
      const sel = { sessionId: primary!.id, provider: "deepseek-official", model: "deepseek-flash" };
      parseOk(await api("session/selectModel", sel));
      const rpcsBefore = rpcs.length;
      const content = [{ type: "text", text: "DSH9_LIVE_PROMPT: read hello.txt and reply" }];
      const promptReq = { requestId: "dsh9-live-stream-req-1", sessionId: primary!.id, mode: "queue", content };
      parseOk(await api("session/prompt", promptReq));

      await mockLlm!.waitForStep2Start();
      await poll((g) => g.counts[0]).toBe("3");
      await poll((g) => Number(g.counts[1])).toBeGreaterThanOrEqual(3);
      await poll((g) => g.text).toContain("DSH9_LIVE_PROMPT");
      mockLlm!.releaseStep2();
      await poll((g) => g.counts[1], 15_000).toBe("4");
      await poll((g) => g.text, 15_000).toContain(mockLlm!.finalMarker);

      const turnViews = rpcs.slice(rpcsBefore).filter((ep) => ep === "trace/view").length;
      const dist = await page.evaluate(() => {
        const l = document.querySelector("estela-workspace")?.shadowRoot?.querySelector('[data-testid="ledger"]');
        return l ? Math.round(l.scrollHeight - l.scrollTop - l.clientHeight) : -1;
      });
      const tag = () =>
        page.evaluate(() => document.querySelector("estela-workspace")?.getAttribute("data-live-instance"));
      expect([turnViews >= 2 && turnViews <= 8, dist >= 0 && dist <= 24, await tag()]).toEqual([true, true, "kept"]);

      await page.waitForTimeout(1_200);
      const rpcsIdle = rpcs.length;
      await page.waitForTimeout(2_500);
      expect(rpcs.slice(rpcsIdle)).toEqual([]);

      const autoTitle = "Estela auto-live title";
      const renRes = parseOk(await api("session/rename", { sessionId: primary!.id, title: autoTitle }));
      const renamed = z.parse(renameSchema, renRes);
      expect(renamed.title).toBe(autoTitle);
      await expect.poll(() => header.getAttribute("aria-label"), { timeout: 10_000 }).toBe(autoTitle);
      await page.waitForTimeout(900);

      const prevId = openIdOf(await est("session/open", { sessionId: primary!.id }));
      const startSeq = Math.max(primary!.lastSeq, renamed.seq) + 1;
      S.appendTurnFrame(primary!.logPath, { startSeq, turn: primary!.lastTurn + 2, userText: marker });
      await page.waitForTimeout(600);
      const afterAppend = await readGeo(page);
      expect([afterAppend.counts[0], afterAppend.text.includes(marker)]).toEqual(["3", false]);

      const nextId = openIdOf(await est("session/open", { sessionId: primary!.id }));
      expect(nextId).not.toBe(prevId);
      const rawDelta = parseOk(await est("trace/view", { traceId: nextId, sinceTraceId: prevId }));
      const delta = await vc.decodeTraceViewOrDelta(rawDelta);
      expect(vc.isTraceViewAppend(delta) && delta.events.length > 0).toBe(true);

      await toggle.click();
      expect(await toggle.getAttribute("data-state")).toBe("paused");
      await toggle.click();
      expect(await toggle.getAttribute("data-state")).toBe("live");
      await poll((g) => g.counts[0]).toBe("4");
      await scrollBottom();
      await poll((g) => g.text).toContain(marker);
      expect([await tag(), errs]).toEqual(["kept", []]);

      await page.reload({ waitUntil: "networkidle" });
      await H.dismissNotices(page);
      await H.openSidebarSession(page, primary!.id, { selectEstela: true });
      const rel = await readGeo(page);
      expect([rel.flags[7], rel.counts[0], rel.counts[1]]).toEqual([false, "4", "5"]);
    });
  });

  it("DSH-7, DSH-8: loads large and 25 MB budget-capped sessions off-thread with virtualized ledger and full reload", async () => {
    let large!: S.SeededSession;
    let budget!: S.SeededLargeSession;
    const dsh = await restartDsh(() => {
      const base = { home: dshHome, cwd: workspace };
      large = S.seedSession({ ...base, title: "Estela large smoke", userText: "large session marker", repeats: 500 });
      budget = S.seedLargeSession({ ...base, targetBytes: 25_000_000, title: "Estela 12 MB budget smoke" });
    });
    await H.withDshPage(browser!, dsh.url, async (page, ctx) => {
      const cookie = await cookieOf(ctx);
      const checkVirt = async (id: string, expectNotice: boolean) => {
        await H.openSidebarSession(page, id, { selectEstela: true });
        const l = await readGeo(page);
        const [rows, scrollH, clientH] = l.nums;
        expect(!l.flags[7] && (!expectNotice || l.flags[3]) && rows > 0 && rows < 100 && scrollH > clientH * 3).toBe(
          true
        );
        assertBounds(l);
      };
      const m7 = await measureColdStall(dsh.port, large.id, cookie);
      process.stdout.write(
        `DSH-7 stall: base=${m7.base.toFixed(1)}ms stall=${m7.stallMs.toFixed(1)}ms probes=${m7.probes}\n`
      );
      await checkVirt(large.id, false);
      expect(m7.stallMs).toBeLessThan(STALL_MS);

      const m8 = await measureColdStall(dsh.port, budget.id, cookie);
      const v = m8.view.trace.view!;
      process.stdout.write(
        `DSH-8 budget: wire=${m8.wireBytes} view=${m8.viewBytes} maxStr=${v.maxString} stall=${m8.stallMs.toFixed(1)}ms\n`
      );
      expect(m8.wireBytes <= BUDGET && m8.viewBytes <= BUDGET && v.fitted && v.withinBudget).toBe(true);
      expect(v.maxString < 4_096 && v.maxString >= 256).toBe(true);
      const longest = m8.view.trace.events.find(
        (e) => e.kind === "tool_result" && e.payload.callId === budget.longest.callId
      )!;
      const capped = z.parse(z.string(), longest.payload.output);
      expect([longest.payload.$truncated, capped.length]).toEqual([[["output"]], v.maxString]);
      expect(capped.includes(budget.longest.tailMarker)).toBe(false);
      const evRes = await H.rpcPost(
        dsh.port,
        CHANNEL,
        "trace/event",
        { traceId: m8.traceId, id: longest.id },
        { cookie }
      );
      const full = await vc.decodeEventDetail(parseOk(evRes));
      const fullOut = full.kind === "tool_result" && typeof full.payload.output === "string" ? full.payload.output : "";
      const orig = z.parse(rawTool, full.originalStatus === "available" ? full.original : undefined);
      const origText = orig.data.message.content[0]?.text ?? "";
      expect([fullOut.length, fullOut.includes(budget.longest.tailMarker)]).toEqual([budget.longest.length, true]);
      expect([orig.data.message.toolCallId, origText.length]).toEqual([budget.longest.callId, budget.longest.length]);
      expect(origText.includes(budget.longest.tailMarker)).toBe(true);
      await checkVirt(budget.id, true);
      expect(m8.stallMs).toBeLessThan(STALL_MS);
    });
  });

  it("DSH-11: follows light theme and Chinese locale from cordis.patch.yml without mutating <html>", async () => {
    const dsh = await restartDsh(() => H.writeDshPatch(dshHome, "light", "zh"));
    await H.withDshPage(
      browser!,
      dsh.url,
      async (page) => {
        await H.openSidebarSession(page, primary!.id);
        const htmlBefore = await htmlAttrs(page);
        await page.getByRole("tab", { name: "Estela" }).click();
        await vis(page.getByTestId("ledger"));
        const s = await readGeo(page);
        expect([s.look[0], s.look[1], s.flags[0], s.flags[2]]).toEqual(["light", "zh-CN", false, true]);
        expect([s.look[2], s.html]).toEqual([s.look[3], htmlBefore]);
        expect(/会话|时间线|全部事件/.test(s.text) && s.text.includes("inspect secret path")).toBe(true);
      },
      { locale: "en-US", colorScheme: "dark" }
    );
  });

  it("DSH-12: uninstalling removes tab, returns 405, leaves no sockets/files, and reinstalling restores it", async () => {
    try {
      await H.withDshPage(browser!, activeDsh!.url, async (page, ctx) => {
        await H.openSidebarSession(page, primary!.id);
        const tab = page.getByRole("tab", { name: "Estela" });
        await vis(tab);
        const [cookie, ports] = [await cookieOf(ctx), await H.listListeningPorts(activeDsh!.pid)];
        expect(ports.length).toBeGreaterThan(0);
        expect((await pluginCli(["remove", "@rivus/dsh-estela"])).exitCode).toBe(0);
        await tab.waitFor({ state: "detached" });
        const r405 = await H.rpcPost(activeDsh!.port, CHANNEL, "session/open", { sessionId: primary!.id }, { cookie });
        expect([r405.status, await H.listListeningPorts(activeDsh!.pid)]).toEqual([405, ports]);
        await assertNoPlugin(dshHome);
        expect((await pluginCli(["add", tarball])).exitCode).toBe(0);
      });
      const dsh = await restartDsh();
      await H.withDshPage(browser!, dsh.url, async (page) => {
        expect(await H.openSidebarSession(page, primary!.id, { selectEstela: true })).toContain("Estela");
        const s = await readGeo(page);
        expect([s.ledger, s.flags[7]]).toEqual([true, false]);
      });
    } finally {
      await activeDsh?.stop();
      activeDsh = undefined;
    }
  });

  it("DSH-13: refuses installing an incompatible tarball and disables a pre-installed incompatible copy at startup", async () => {
    const dir = join(rootTmp, "dsh-incompat");
    const [inHome, inFake, inWs] = await makeDirs(dir);
    const inEnv = H.createDshEnv(inHome, inFake);
    const badTgz = await H.repackWithEnginesDsh(tarball, ">=99", dir, tracker);
    const ref = await pluginCli(["add", badTgz], inEnv);
    expect([ref.exitCode, /incompatible/i.test(ref.stderr), ref.stderr.includes("allow-version")]).toEqual([
      1,
      true,
      true
    ]);
    await assertNoPlugin(inHome);

    expect((await pluginCli(["add", tarball], inEnv)).exitCode).toBe(0);
    const session = S.seedSession({ home: inHome, cwd: inWs, title: "Incompat startup check" });
    await H.setEnginesDsh(join(inHome, "profiles/web/node_modules/@rivus/dsh-estela/package.json"), ">=99");
    const inDsh = await H.startDshWeb(dshBin, inEnv, tracker);
    try {
      await H.withDshPage(browser!, inDsh.url, async (page) => {
        const tabs = await H.openSidebarSession(page, session.id);
        expect(tabs).toEqual(expect.arrayContaining(["Chat", "Trajectory"]));
        expect(tabs).not.toContain("Estela");
        expect(inDsh.output()).toMatch(/disabling profile plugin/i);
      });
    } finally {
      await inDsh.stop();
    }
  });
});
