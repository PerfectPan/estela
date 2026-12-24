import type { Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { claudeAssistant, claudeRecord, claudeUser } from "../fixture-home.ts";
import {
  assertCdS1AcrossCompaction,
  ctx,
  expect,
  openWorkspace,
  selectRequest,
  test,
  writeCostTrace
} from "./harness.ts";

const totals = (page: Page, label: string, table = "Session totals") => {
  const rh = page.getByRole("rowheader", { name: label, exact: true });
  return page.getByRole("table", { name: table }).getByRole("row").filter({ has: rh }).getByRole("cell");
};

async function runs(slug: string) {
  const home = join(ctx.root, slug);
  const dir = join(home, ".claude/projects/retries");
  await mkdir(dir, { recursive: true });
  for (const [i, name] of ["Alpha", "Beta", "Gamma"].entries()) {
    const base = { sessionId: `session-${name}`, cwd: "/work/retries" };
    const at = (s: number) => new Date(Date.UTC(2026, 0, i + 1) + s * 1000).toISOString();
    const fail = i === 1;
    const res = [
      { type: "tool_result", tool_use_id: "call", is_error: fail, content: fail ? "fail" : "x".repeat(5000) }
    ];
    const usage = { input_tokens: 10_000 * (i + 1), output_tokens: 2000 };
    const aOpts = {
      model: "claude-sonnet-4-5-20250929",
      requestId: "req",
      stop: "tool_use",
      usage,
      extra: { ...base, timestamp: at(1) }
    };
    const asst = claudeAssistant("e-1", [{ type: "tool_use", id: "call", name: "Bash", input: {} }], aOpts);
    const dur = claudeRecord(
      { type: "system", subtype: "turn_duration", uuid: "e-3", durationMs: 1000 * (i + 1), timestamp: at(3) },
      base
    );
    const u0 = claudeUser("e-0", `${name} run`, { ...base, timestamp: at(0) });
    const u2 = claudeUser("e-2", res, { ...base, timestamp: at(2) });
    await writeFile(join(dir, `session-${name}.jsonl`), u0 + asst + u2 + dur);
  }
  return home;
}

async function pickSession(page: Page, query: string) {
  const d = page.getByRole("dialog");
  await d.getByRole("searchbox").fill(query);
  await d.getByRole("button").filter({ hasText: query }).first().click();
  await expect(d).toHaveCount(0);
}

test("CD-S1..S7: context compare across compaction and Shift-click compare ring", async ({ page, launch }) => {
  await openWorkspace(page, launch, ctx.homes.main.claudeRising);
  await assertCdS1AcrossCompaction(page);
  await selectRequest(page, "900 in");
  await page.getByRole("tab", { name: "Compare" }).click();
  const compare = page.getByTestId("context-compare");
  await compare.getByTestId("compare-before-compaction").click();
  await expect(compare.getByTestId("compare-tokens")).toContainText("3k → 900");
  const box = (await page.locator("rect[data-marker=request]").first().boundingBox())!;
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.up("Shift");
  await expect(compare.getByTestId("compare-tokens")).toContainText("1k → 900");
  await expect(page.getByTestId("compare-ring")).toHaveCount(1);
});

test("session comparison: swap, switch, localize, .context-series dashes, WS recovery, unpriced, and 390px", async ({
  page,
  launch
}) => {
  const home = await runs("compare-browser");
  const server = await launch({ args: ["--no-auth", "--no-open"], home });
  const [loads, unexpected]: [string[], string[]] = [[], []];
  page.on("websocket", (s) => {
    s.on("framesent", ({ payload }) => {
      const t = String(payload);
      if (t.includes("load-trace")) {
        loads.push(t);
      }
      if (/follow-trace|get-event/.test(t)) {
        unexpected.push(t);
      }
    });
  });
  await page.goto(server.base);
  const row = (n: string) => page.getByRole("option").filter({ hasText: n });
  await row("Alpha run").click();
  const [a, b, c] = await Promise.all(
    ["Alpha run", "Beta run", "Gamma run"].map((n) => row(n).getAttribute("data-trace-id"))
  );
  await page.getByRole("button", { name: "Compare sessions" }).click();
  await expect(page.getByRole("dialog").getByRole("button").filter({ hasText: "Alpha run" })).toBeDisabled();
  await pickSession(page, "Beta run");
  await expect(page).toHaveURL(`${server.base}#/compare/${a}/${b}`);
  const hasRow = (label: string, vals: string[], table?: string) => expect(totals(page, label, table)).toHaveText(vals);
  await hasRow("Input tokens", ["10,000", "20,000", "+10,000"]);
  await hasRow("List cost", ["$0.06", "$0.09", "+$0.03"]);
  await hasRow("Failed tools", ["0", "1", "+1"]);
  const bash = page.getByRole("table", { name: "Tool calls" }).getByRole("rowgroup").filter({ hasText: "Bash" });
  await expect(bash).toContainText("4,096 B*");
  expect(loads).toHaveLength(2);

  await page.getByRole("link", { name: "Swap A/B" }).click();
  await hasRow("Input tokens", ["20,000", "10,000", "−10,000"]);
  expect(loads).toHaveLength(2);
  await page.getByRole("button", { name: "Change A" }).click();
  await pickSession(page, "Gamma run");
  await hasRow("Input tokens", ["30,000", "10,000", "−20,000"]);
  await page.reload();
  await hasRow("Input tokens", ["30,000", "10,000", "−20,000"]);
  await page.getByTestId("language-switch").click();
  await hasRow("输入 Token", ["30,000", "10,000", "−20,000"], "会话汇总");
  await page.getByTestId("language-switch").click();
  expect(unexpected).toEqual([]);
  await expect(page.getByRole("link", { name: "Open A" })).toHaveAttribute("href", `#/s/${c}`);

  const mainServer = await launch({ args: ["--no-open", "--no-auth"] });
  let drop: () => Promise<void>;
  await page.routeWebSocket("**/*", (s) => {
    const backend = s.connectToServer();
    drop = () => s.close();
    s.onMessage((msg) => backend.send(msg));
  });
  const absent = "f".repeat(24);
  for (const [slug, msg] of [
    [`${absent}/%2Ftmp%2Fprivate`, "Invalid comparison link"],
    [`${absent}/${absent}`, "two different sessions"]
  ] as const) {
    await page.goto(`${mainServer.base}#/compare/${slug}`);
    await expect(page.getByRole("alert")).toContainText(msg);
  }
  const broken = (await page.getByRole("option").filter({ hasText: "Could not read" }).getAttribute("data-trace-id"))!;
  const avail = (await page
    .locator("[data-agent=claude-code][data-trace-id]")
    .filter({ hasText: "Run the tests" })
    .getAttribute("data-trace-id"))!;
  await page.goto(`${mainServer.base}#/compare/${avail}/${broken}`);
  await expect(page.getByRole("region", { name: "B", exact: true }).getByRole("alert")).toContainText(
    "unknown format generation"
  );
  await page.getByRole("button", { name: "Change B" }).click();
  await pickSession(page, "Start the task");
  await hasRow("Compactions", ["0", "1", "+1"]);
  await expect(page.locator(".context-series").last().locator("[stroke-dasharray]")).toHaveCount(1);
  await drop!();
  const banner = page.getByTestId("connection-lost");
  await expect(page.getByRole("button", { name: "Change A" })).toBeDisabled();
  await banner.getByRole("button", { name: "Reload" }).click();
  await expect(banner).toHaveCount(0);

  const extra = join(home, "extra.trace.json");
  await writeCostTrace(extra);
  const ws = await openWorkspace(page, launch, extra, { home });
  await page.getByRole("button", { name: "Compare sessions" }).click();
  await pickSession(page, "Alpha run");
  await hasRow("List cost", ["$0.08 1 of 4 unpriced", "$0.06", "—"]);
  await page.setViewportSize({ width: 390, height: 768 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("link", { name: "Open A" }).click();
  await expect(page).toHaveURL(`${ws.base}#/s/${ws.traceId}`);
});
