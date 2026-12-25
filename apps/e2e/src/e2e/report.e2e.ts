import { realpathSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  activePanel,
  buildReportFile,
  ctx,
  expect,
  generateTrace,
  openWorkspace,
  selectRequest,
  test,
  trackNetwork
} from "./harness.ts";

const homeForms = (h: string) =>
  [
    h,
    h.replaceAll(/[^A-Za-z0-9]/g, "-"),
    h.split("/").map(encodeURIComponent).join("%2F"),
    h.slice(1),
    h.replaceAll("/", "\\/")
  ].map((s) => s.toLowerCase());

test("S9: Export report modal writes a redacted file:// report in the export language", async ({ page, launch }) => {
  const home = ctx.homes.main.home;
  const server = await openWorkspace(page, launch, ctx.homes.main.claudeHomeCwd, { env: { ESTELA_REDACT: "0" } });
  await expect(page.locator("section").first()).toContainText(home);

  await page.getByTestId("language-switch").click();
  await page.getByTestId("export-report").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toContainText("会话文本和文件内容仍保留在报告中");
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { includeHidden: true })).toHaveCount(0);
  for (let n = 0; n < 4; n++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.getByTestId("export-report").click();
  await page.getByTestId("export-confirm").click();
  const shown = (await dialog.getByTestId("export-path").innerText()).trim();
  expect(shown).toMatch(/estela-report-[0-9a-f]{8}-\d{8}-\d{6}\/index\.html$/);
  expect(shown.startsWith(realpathSync(server.cwd))).toBe(true);
  await dialog.getByRole("button", { name: "关闭" }).click();

  expect(await readdir(shown.slice(0, -"/index.html".length))).toEqual(["index.html"]);
  const lower = (await readFile(shown, "utf8")).toLowerCase();
  expect([...homeForms(home), ...homeForms(homedir())].filter((f) => lower.includes(f))).toEqual([]);

  const report = await page.context().newPage();
  const net = trackNetwork(report);
  await report.goto(`${pathToFileURL(shown).href}#/compare/${"a".repeat(24)}/${"b".repeat(24)}`);
  await expect(report.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(report.getByTestId("report-banner")).toContainText("会话文本和文件内容仍保留");
  for (const tid of ["export-report", "follow-toggle"]) {
    await expect(report.getByTestId(tid)).toHaveCount(0);
  }
  await expect(report.getByRole("button", { name: "Compare sessions" })).toHaveCount(0);
  await expect(report.locator("section").first()).toContainText("~/work/app");

  await report.getByTestId("language-switch").click();
  await expect(report.locator("html")).toHaveAttribute("lang", "en");
  await report.locator("[data-row-type=event]").filter({ hasText: "diff --git" }).click();
  await expect(activePanel(report)).toContainText("diff --git a~/work/app/src/a.ts b~/work/app/src/a.ts");
  await report.getByRole("tab", { name: "Raw" }).click();
  await expect(activePanel(report)).toContainText('"type": "user"');
  await selectRequest(report, "600 in");
  await report.getByRole("tab", { name: "Model saw" }).click();
  await expect(report.getByTestId("model-saw")).toBeVisible();
  await report.getByRole("tab", { name: "Compare" }).click();
  await expect(report.getByTestId("context-compare").getByTestId("compare-tokens")).toContainText("3k → 600");
  await report.getByTestId("language-switch").click();
  await expect(report.getByTestId("context-compare")).toContainText("被压缩隐藏");
  expect(net).toEqual([]);
});

test("build writes a truncated report marking events without originals and makes no network requests", async ({
  page
}) => {
  const dir = join(ctx.root, "truncated");
  try {
    await page.goto(pathToFileURL(await buildReportFile(await generateTrace(dir, 10000), join(dir, "report"))).href);
    await expect(page.getByTestId("report-truncated")).toHaveText(/first 2,000 of 10,\d{3} events/);
    const network = trackNetwork(page, true);
    await page.keyboard.press("/");
    const find = page.getByRole("searchbox");
    await find.fill("CLAUDE-SONNET-5");
    await find.press("Shift+Enter");
    await expect(activePanel(page).locator("mark")).toHaveText("claude-sonnet-5");
    await page.getByRole("tab", { name: "Raw" }).click();
    await expect(activePanel(page)).toContainText("not included in this report");
    await page.getByRole("button", { name: "Bottlenecks" }).click();
    await expect(page.getByRole("region", { name: "Bottlenecks" })).toBeVisible();
    expect(network).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
