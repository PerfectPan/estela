import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  activePanel,
  assertS7AfterCompaction,
  buildReportFile,
  ctx,
  expect,
  generateTrace,
  openModelSaw,
  openWorkspace,
  test,
  writeCostTrace,
  writeTranscriptFixture
} from "./harness.ts";

const sessions = ctx.homes.main;
const elapsedMs = (t: string) =>
  t
    .split(":")
    .map(Number)
    .reduce((a, b) => a * 60 + b, 0) * 1000;

test.describe("S2 & S11: launch OTP URL and theme", () => {
  test.use({ colorScheme: "light" });
  test("?s=<traceId> lands on #/s/<traceId> and dark theme persists across reload", async ({ page, launch }) => {
    const server = await launch({ args: [sessions.claudePlain], waitOpened: true });
    const [opened] = server.opened();
    expect(opened).toMatch(new RegExp(`\\?s=${server.traceId}#devframe_otp=\\w+$`));
    await page.goto(opened!);
    await expect(page.getByTestId("ledger")).toBeVisible();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#/s/${server.traceId}`);
    expect(new URL(page.url()).searchParams.has("s")).toBe(false);
    await expect(page.getByTestId("export-report")).toBeVisible();
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-theme", "light");
    await page.getByTestId("theme-switch").click();
    await page.getByTestId("theme-switch").click();
    await page.reload();
    await expect(root).toHaveAttribute("data-theme", "dark");
  });
});

test.describe("S14, S5, S7: locale, compaction bars, and Model saw", () => {
  test.use({ locale: "zh-CN" });
  test("zh-CN switches to en, compaction bars drop, and Model saw matches counts & snapshots", async ({
    page,
    launch
  }) => {
    await openWorkspace(page, launch, sessions.claudeRising);
    const [root, header] = [page.locator("html"), page.locator("section").first()];
    const promptText = async (kind: string) => {
      await page.locator("[role=listitem]").filter({ hasText: kind }).first().click();
      return activePanel(page).getByTestId("inspector-body").innerText();
    };
    await expect(root).toHaveAttribute("lang", "zh-CN");
    await expect(header).toContainText(/\d+月\d+日/);
    const [title, prompt] = [await header.getAttribute("aria-label"), await promptText("用户")];
    await page.getByTestId("language-switch").click();
    await page.reload();
    await expect(root).toHaveAttribute("lang", "en");
    expect([await header.getAttribute("aria-label"), await promptText("USER")]).toEqual([title, prompt]);

    const rule = page.locator("[data-marker=compaction]");
    await expect(rule).toHaveAttribute("data-label", "compacted  3.5k → 400");
    const at = Number(await rule.getAttribute("x")) + 4;
    const bars = await page
      .locator("rect[data-marker=request]")
      .evaluateAll((rs) =>
        rs.map((r) => [Number(r.getAttribute("x")) + 1.5, Number(r.getAttribute("height"))] as const)
      );
    const [before, after] = [
      bars.filter((b) => b[0] < at).map((b) => b[1]),
      bars.filter((b) => b[0] > at).map((b) => b[1])
    ];
    expect([before.length, after.length]).toEqual([3, 2]);
    expect(before[0]!).toBeLessThan(before[2]!);
    expect(Math.max(...after)).toBeLessThan(before[2]!);
    await assertS7AfterCompaction(page);
  });
});

test("S7: Model saw matches prompt snapshots and links back to snapshot source", async ({ page, launch }) => {
  await openWorkspace(page, launch, sessions.claudeSnapshot);
  const first = await openModelSaw(page, "1k in");
  await expect(first.locator("[data-slot=system]")).toHaveAttribute("data-status", "present");
  await expect(first.locator("[data-slot=tools]")).toHaveAttribute("data-status", "unavailable");
  const saw = await openModelSaw(page);
  await expect(saw.locator(".hatched")).toHaveCount(0);
  await expect(saw).toContainText("complete");
  await saw.locator("[data-slot=system] [data-testid=slot-source]").click();
  await page.getByRole("tab", { name: "Input" }).click();
  await expect(activePanel(page)).toContainText("You are a test agent.");
  await expect(activePanel(page)).toContainText("input_schema");
});

test("S6 brush, lane folding, find-in-session, and list-price cost", async ({ page, launch }) => {
  const dir = join(ctx.root, "s6-cost");
  try {
    await mkdir(dir, { recursive: true });
    await openWorkspace(page, launch, await generateTrace(dir, 640));
    const range = page.getByTestId("timeline-range");
    const all = await range.innerText();
    const plot = (await page.getByTestId("timeline-plot").boundingBox())!;
    const y = plot.y + plot.height / 2;
    await page.mouse.move(plot.x + plot.width * 0.4, y);
    await page.mouse.down();
    await page.mouse.move(plot.x + plot.width * 0.7, y, { steps: 8 });
    await page.mouse.up();
    await expect(range).toContainText("selected");
    const [from, to] = [page.getByTestId("brush-from"), page.getByTestId("brush-to")];
    const [lo, hi] = [Number(await from.getAttribute("aria-valuenow")), Number(await to.getAttribute("aria-valuenow"))];
    for (const time of (await page.locator("[data-row-type=event] [data-testid=row-time]").allInnerTexts()).map(
      elapsedMs
    )) {
      expect(time).toBeGreaterThanOrEqual(lo - 1000);
      expect(time).toBeLessThanOrEqual(hi);
    }
    await from.focus();
    await page.keyboard.press("Shift+ArrowRight");
    expect(Number(await from.getAttribute("aria-valuenow"))).toBeGreaterThan(lo);
    await page.keyboard.press("Escape");
    await expect(range).toHaveText(all);

    const file = join(dir, "lanes-find.trace.json");
    const term = "修复💡[a.*]+";
    const longOut = `${"line\n".repeat(600)}ERROR ${term}${"x".repeat(5000)}beyond-cap`;
    const rows: [string, string, Record<string, unknown>, string?][] = [
      ["u1", "user", { text: "Initial" }],
      ["r1", "request", { model: "test", usage: { inputTokens: 123 } }],
      ["spawn", "tool_call", { callId: "spawn", name: "Task" }],
      ["sub", "reasoning", { text: `<b>${term}</b>\u202e${term}` }, "worker"],
      ["h1", "hook", { type: "hook_success" }, "worker"],
      ["call", "tool_call", { callId: "work", name: "Execute", args: { cmd: ["run", term] } }],
      ["out", "tool_result", { callId: "work", isError: true, output: longOut }],
      ["compact", "compaction", { trigger: "auto", summaryEventId: "summary" }],
      ["summary", "user", { compactSummary: true, text: `Summary ${term}` }]
    ];
    const agents = [{ id: "main" }, { id: "worker", parentId: "main", spawnEventId: "spawn", title: "Review" }];
    const meta = {
      id: "lanes-find",
      capabilities: ["requests", "reasoning", "subagents", "hooks", "compaction"],
      agents
    };
    await writeTranscriptFixture(
      file,
      meta,
      rows.map(([id, kind, payload, agentId]) => ({ id, kind, payload, ...(agentId ? { agentId } : {}) }))
    );
    await openWorkspace(page, launch, file);
    const ledger = page.getByTestId("ledger");
    const sel = ledger.locator("[data-selected=true]");
    await ledger.locator("[data-row-type=subagent]").first().click();
    await page.getByTestId("layout-lanes").click();
    await expect(page.locator('[id="ledger-row-e%3Aspawn"]')).toHaveAttribute("data-selected", "true");
    const main = ledger.locator("[data-row-type=lane]").first();
    await main.click();
    await ledger.focus();
    for (const [key, exp] of [
      ["Enter", "true"],
      ["Space", "false"]
    ] as const) {
      await page.keyboard.press(key);
      await expect(main.locator("button").first()).toHaveAttribute("aria-expanded", exp);
    }
    await page.getByTestId("layout-turns").click();

    await page.getByRole("radio", { name: "Requests", exact: true }).click();
    await page.keyboard.press("/");
    const search = page.getByRole("searchbox", { name: "Find in session" });
    const status = page.getByRole("search").getByRole("status");
    await search.fill("beyond-cap");
    await expect(status).toHaveText("0 matches");
    await search.fill(term.toUpperCase());
    await expect(status).toHaveText("4 matches");
    await search.press("Enter");
    await expect(sel).toHaveId("ledger-row-e%3Asub");
    await expect(activePanel(page)).toContainText(`<b>${term}</b><U+202E>`);
    await expect(activePanel(page).locator("b")).toHaveCount(0);
    await search.press("Enter");
    await search.press("Enter");
    await expect(sel).toHaveId("ledger-row-e%3Acall");
    await expect(activePanel(page)).toContainText("beyond-cap");
    await search.press("Escape");
    await expect(ledger).toBeFocused();

    const costFile = join(dir, "cost.trace.json");
    await writeCostTrace(costFile);
    await openWorkspace(page, launch, costFile);
    await expect(page.getByTestId("session-cost")).toContainText("$0.08");
    await expect(page.getByTestId("session-cost")).toContainText("1 of 4 requests unpriced");
    await expect(page.getByTestId("turn-totals").nth(0)).toContainText("$0.05");
    await expect(page.getByTestId("turn-totals").nth(2)).toContainText("cost unavailable");
    for (const [id, text] of [
      ["e:r1", "cache read $0.006"],
      ["e:r3", "Cost unavailable: no price for claude-test"]
    ] as const) {
      await page.locator(`[id="ledger-row-${encodeURIComponent(id)}"]`).click();
      await expect(page.getByTestId("request-cost")).toContainText(text);
    }
    await page.getByTestId("layout-lanes").click();
    await expect(page.getByTestId("lane-totals").nth(1)).toContainText("$0.006");
    await page.goto(pathToFileURL(await buildReportFile(costFile, join(dir, "report"))).href);
    await expect(page.getByTestId("session-cost")).toContainText("$0.08");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
