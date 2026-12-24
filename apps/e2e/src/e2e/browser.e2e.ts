import type { Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { claudeAssistant } from "../fixture-home.ts";
import { activePanel, ctx, expect, test } from "./harness.ts";

const railCount = (page: Page, agent: string) => page.locator(`button[data-agent="${agent}"] > span`).last();

test("S1, S4, shortcuts, and content search from the session browser", async ({ page, launch }) => {
  const server = await launch({ waitOpened: true });
  const [opened] = server.opened();
  expect(opened).toContain("#devframe_otp=");
  await page.goto(opened!);

  const { counts } = ctx.homes.main;
  await expect(page.locator("[data-trace-id]")).toHaveCount(counts["claude-code"] + counts.codex + counts.grok);
  for (const agent of ["claude-code", "codex", "grok"] as const) {
    await expect(railCount(page, agent)).toHaveText(String(counts[agent]));
  }

  const search = page.getByRole("searchbox");
  await page.getByRole("button", { name: "Search sessions", exact: true }).click();
  await expect(search).toBeFocused();
  await page.locator("h1").click();
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();

  const queries = [
    ["SUITE failed", "The suite failed.", "Input", true],
    ["1 failed", "1 failed", "Output", false]
  ] as const;
  for (const [query, text, tab, enter] of queries) {
    await search.fill(query);
    await expect(page.getByTestId("content-match")).toContainText(text);
    await (enter ? search.press("Enter") : page.getByRole("button", { name: "Open matching event" }).click());
    await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    await expect(activePanel(page)).toContainText(text);
    await page.goBack();
  }

  await search.fill("");
  const broken = page.locator('[data-trace-id][data-agent="claude-code"]').filter({ hasText: "Could not read" });
  await broken.click();
  await expect(page.getByTestId("read-error")).toContainText("unknown format generation");
  await page.goto(`${server.base}#/s/${await broken.getAttribute("data-trace-id")}`);
  const panel = page.getByTestId("load-error");
  await expect(panel).toContainText("app-unknown-generation/session.jsonl");
  await expect(panel.getByTestId("unknown-format-hint")).toBeVisible();
});

test("S3, --no-content-index, and aliased @e0 content jump with HTML/bidi escaping", async ({ page, launch }) => {
  const { home, counts } = ctx.homes.noCodex;
  const noCodex = await launch({ args: ["--no-auth", "--no-open", "--no-content-index"], home });
  await page.goto(noCodex.base);
  await expect(railCount(page, "codex")).toHaveText("0");
  await expect(page.locator('button[data-agent="codex"]')).toContainText("~/.codex");
  await expect(page.locator('[data-trace-id][data-agent="claude-code"]')).toHaveCount(counts["claude-code"]);
  const search = page.getByRole("searchbox");
  await search.fill("suite failed");
  await expect(page.getByText("No sessions match.")).toBeVisible();
  await search.fill("Run the tests");
  await expect(page.getByRole("button", { name: "Open session" })).toBeEnabled();

  const jumpHome = await mkdtemp(join(ctx.root, "jump-"));
  const project = join(jumpHome, ".claude/projects/app");
  await mkdir(project, { recursive: true });
  const fixture = await readFile(ctx.homes.main.claudePlain, "utf8");
  const replies = Array.from({ length: 100 }, (_, i) => {
    const text = i === 99 ? `${"x".repeat(4500)} <b>远程诊断</b>\u202e` : `reply ${i}`;
    const extra = { sessionId: "s-plain", timestamp: new Date(Date.UTC(2026, 0, 1, 0, 1, i)).toISOString() };
    return claudeAssistant(i === 99 ? "@e0" : `reply-${i}`, [{ type: "text", text }], { id: `later-${i}`, extra });
  });
  await writeFile(join(project, "session.jsonl"), `${fixture.trimEnd()}\n${replies.join("")}`);
  await page.goto((await launch({ home: jumpHome, args: ["--no-auth", "--no-open"] })).base);
  await search.fill("诊断");
  await expect(page.getByTestId("content-match")).toContainText("<b>远程诊断</b><U+202E>");
  await expect(page.getByTestId("content-match").locator("b")).toHaveCount(0);
  await search.fill("远程诊断");
  await search.press("Enter");
  const selection = page.getByTestId("ledger").locator("[aria-selected=true]");
  await expect(selection).toBeInViewport();
  await expect(activePanel(page)).toContainText("远程诊断");
  await page.reload();
  await expect(selection).toHaveCount(0);
});
