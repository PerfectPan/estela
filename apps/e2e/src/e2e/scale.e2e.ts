import type { Page } from "@playwright/test";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { activePanel, ctx, expect, generateCodex, generateTrace, openWorkspace, test } from "./harness.ts";

declare global {
  interface Window {
    longTasks: number[];
  }
}

const BUDGET = 12 * 1000 * 1000;
const S12_BYTES = Number(process.env.ESTELA_E2E_S12_BYTES ?? 350 * 1024 * 1024);
const note = (type: string, description: string) => {
  test.info().annotations.push({ type, description });
  process.stdout.write(`${type}: ${description}\n`);
};
const observeLongTasks = (page: Page) =>
  page.evaluate(() => {
    window.longTasks = [];
    new PerformanceObserver((l) => window.longTasks.push(...l.getEntries().map((e) => e.duration))).observe({
      type: "longtask"
    });
  });

test("S8 & find scale: 10k scroll (<100 rows) and dense search stay bounded (<= 200 ms)", async ({ page, launch }) => {
  const dir = join(ctx.root, "s8");
  try {
    await openWorkspace(page, launch, await generateTrace(dir, 10_000));
    await expect(page.getByTestId("timeline-range")).toContainText(/10,\d{3} events/);
    await observeLongTasks(page);
    const ledger = page.getByTestId("ledger");
    const box = (await ledger.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const state = () =>
      ledger.evaluate(
        (el) =>
          [el.scrollTop, el.scrollHeight - el.clientHeight, el.querySelectorAll("[role=listitem]").length] as const
      );
    let [maxRows, steps] = [0, 0];
    for (let cur = await state(); cur[0] < cur[1] - 1 && steps < 2000; steps++) {
      const before = cur[0];
      await page.mouse.wheel(0, 1200);
      await expect.poll(async () => (cur = await state())[0]).toBeGreaterThan(before);
      maxRows = Math.max(maxRows, cur[2]);
    }
    const scrollTasks = await page.evaluate(() => window.longTasks);
    note("S8", `${steps} steps, max ${maxRows} rows, longest ${Math.round(Math.max(0, ...scrollTasks))} ms`);
    expect(steps).toBeGreaterThan(50);
    expect(maxRows).toBeLessThan(100);
    expect(scrollTasks.filter((d) => d > 200)).toEqual([]);

    await page.keyboard.press("/");
    const plotBox = (await page.getByTestId("timeline-plot").boundingBox())!;
    const svgNodes = await page.locator("svg:has([data-testid=timeline-plot]) *").count();
    await observeLongTasks(page);
    const search = page.getByRole("searchbox");
    await search.fill("e");
    const hits = Number((await page.getByRole("search").getByRole("status").innerText()).replace(/\D/g, ""));
    const ticks = ((await page.locator("path[data-marker=search]").getAttribute("d"))!.match(/M/g) ?? []).length;
    expect(hits).toBeGreaterThan(5000);
    expect(ticks).toBeGreaterThan(100);
    expect(ticks).toBeLessThanOrEqual(plotBox.width + 1);
    await search.press("Shift+Enter");
    await expect(ledger.locator("[data-selected=true]")).toBeInViewport();
    expect(await page.locator("svg:has([data-testid=timeline-plot]) *").count()).toBeLessThan(svgNodes + 10);
    const longest = Math.max(0, ...(await page.evaluate(() => window.longTasks)));
    note("Find", `${hits} hits, ${ticks} ticks, longest ${longest} ms`);
    expect(longest).toBeLessThanOrEqual(200);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("S12: 350 MB Codex rollout loads within 12 MB budget and expands shortened output", async ({ page, launch }) => {
  test.setTimeout(600_000);
  const home = join(ctx.root, "s12-home");
  const sessionsDir = join(home, ".codex/sessions/2026/01/01");
  await mkdir(sessionsDir, { recursive: true });
  try {
    const large = await generateCodex(sessionsDir, S12_BYTES);
    note("S12 file", `${large.bytes}B, ${large.turns} turns`);
    let bytes = 0;
    page.on(
      "response",
      (res) =>
        void res.body().then(
          (b) => (bytes += b.byteLength),
          () => {}
        )
    );
    page.on("websocket", (s) =>
      s.on(
        "framereceived",
        (f) => (bytes += typeof f.payload === "string" ? Buffer.byteLength(f.payload) : f.payload.byteLength)
      )
    );

    const server = await launch({ args: ["--no-auth", "--no-open"], home });
    await page.goto(server.base);
    await page.locator('[data-trace-id][data-agent="codex"]').dblclick();
    await expect(page.getByTestId("loading")).toContainText(" of ");
    await expect(page.getByTestId("ledger")).toBeVisible({ timeout: 300_000 });
    const bn = page.getByRole("button", { name: "Bottlenecks" });
    await bn.click();
    await expect(page.getByTitle("Largest visible output from apply_patch")).toHaveText(/\*$/);
    await bn.click();

    let last = -1;
    await expect.poll(() => [last === bytes, (last = bytes)][0], { intervals: [250] }).toBe(true);
    expect(bytes).toBeLessThanOrEqual(BUDGET);

    await page.getByTestId("shortened").first().click();
    await page.getByRole("tab", { name: "Output" }).click();
    await expect(activePanel(page).getByTestId("shortened-notice")).toContainText("Showing the full text", {
      timeout: 60_000
    });
    expect((await activePanel(page).getByTestId("inspector-body").innerText()).length).toBeGreaterThan(4096);
    await page.getByRole("tab", { name: "Raw" }).click();
    await expect(activePanel(page)).toContainText('"type": "response_item"', { timeout: 60_000 });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
