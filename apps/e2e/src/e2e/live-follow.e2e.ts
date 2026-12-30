import type { Page } from "@playwright/test";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { claudeAssistant, claudeCompaction, claudeUser } from "../fixture-home.ts";
import { ctx, expect, openWorkspace, test } from "./harness.ts";

const base = { sessionId: "s-live-follow", cwd: "/work/live-app" };
const at = (ms: number) => new Date(ms).toISOString();

function claudeTurn(i: number, prompt: string): string {
  const t = Date.UTC(2026, 0, 1) + i * 4000;
  const usage = { input_tokens: 500 + i * 100, output_tokens: 25 };
  const opts = {
    model: "claude-sonnet-4-6",
    requestId: `req-live-${i}`,
    usage,
    extra: { ...base, timestamp: at(t + 1000) }
  };
  return (
    claudeUser(`live-u-${i}`, prompt, { ...base, timestamp: at(t) }) +
    claudeAssistant(`live-a-${i}`, [{ type: "text", text: `Reply ${i}` }], opts)
  );
}

const readTurns = (page: Page) =>
  page.evaluate(() => {
    const hit = [...document.querySelectorAll("section dl > div")].find((i) =>
      /^turns?$/i.test(i.querySelector("dt")?.textContent.trim() ?? "")
    );
    return hit?.querySelector("dd")?.textContent.trim() ?? null;
  });

test("live follow: append deltas, compaction reset, Pause/Resume, auto-tail, find count, and bottlenecks sort/focus", async ({
  page,
  launch
}) => {
  const dir = join(ctx.root, "live-all");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "session.jsonl");
  const append = (text: string) => appendFile(file, text, "utf8");
  await writeFile(
    file,
    Array.from({ length: 16 }, (_, i) => claudeTurn(i + 1, `Prompt number ${i + 1}`)).join(""),
    "utf8"
  );
  await openWorkspace(page, launch, file);

  const [toggle, ledger] = [page.getByTestId("follow-toggle"), page.getByTestId("ledger")];
  await expect(toggle).toHaveAttribute("data-state", "live");
  await expect.poll(() => readTurns(page)).toBe("16");
  await page.locator('[id="ledger-row-e%3Alive-u-1"]').click();
  const modelTab = page.getByRole("tab", { name: "Model saw" });
  await modelTab.click();
  const scrollTo = (bottom: boolean) =>
    ledger.evaluate((el, b) => {
      el.scrollTop = b ? el.scrollHeight : Math.max(40, Math.floor((el.scrollHeight - el.clientHeight) / 3));
      el.dispatchEvent(new Event("scroll"));
      return el.scrollTop;
    }, bottom);
  const scrollBefore = await scrollTo(false);
  const keptScroll = async () =>
    expect(Math.abs((await ledger.evaluate((el) => el.scrollTop)) - scrollBefore)).toBeLessThanOrEqual(2);

  // 1. Append delta preserves tab & scroll.
  await append(claudeTurn(17, "LIVE_APPEND_TURN_17"));
  await expect.poll(() => readTurns(page), { timeout: 10_000 }).toBe("17");
  await expect(modelTab).toHaveAttribute("aria-selected", "true");
  await keptScroll();

  // 2. Compaction reset shows marker & preserves scroll.
  const t18 = Date.UTC(2026, 0, 1) + 18 * 4000;
  const comp = claudeCompaction(
    ["live-cb", "live-cs", "live-u-17", "live-a-17"],
    [4200, 600],
    "Summary.",
    [at(t18), at(t18 + 500)],
    base
  );
  await append(`${comp}${claudeTurn(18, "POST_COMPACTION_TURN_18")}`);
  await expect.poll(() => readTurns(page), { timeout: 10_000 }).toBe("18");
  await expect(page.locator("[data-marker=compaction]")).toHaveCount(1);
  await keptScroll();

  // 3. Pause freezes updates; Resume catches up.
  await toggle.click();
  await expect(toggle).toHaveAttribute("data-state", "paused");
  await append(claudeTurn(19, "PAUSED_TURN_19"));
  await page.waitForTimeout(1_200);
  expect(await readTurns(page)).toBe("18");
  await toggle.click();
  await expect.poll(() => readTurns(page), { timeout: 10_000 }).toBe("19");

  // 4. Find-in-session count updates on append without moving scroll.
  await page.getByRole("button", { name: "Find in session" }).click();
  const [search, count] = [page.getByRole("searchbox"), page.getByRole("search").getByRole("status")];
  await search.fill("Prompt number");
  await search.press("Enter");
  await expect(count).toHaveText("1 / 16");
  await append(claudeTurn(20, "Prompt number 20"));
  await expect(count).toHaveText("1 / 17", { timeout: 10_000 });
  await search.press("Escape");

  // 5. Bottom auto-tail reveals newly appended turn.
  await scrollTo(true);
  await append(claudeTurn(21, "AUTO_TAIL_TURN_21"));
  await expect(ledger).toContainText("AUTO_TAIL_TURN_21", { timeout: 10_000 });

  // 6. Bottlenecks live tool call + failed result preserves focus & sort.
  await page.getByRole("button", { name: "Bottlenecks" }).click();
  const panel = page.getByRole("region", { name: "Bottlenecks" });
  const callBlock = [{ type: "tool_use", id: "check", name: "Check", input: { command: "verify" } }];
  await append(
    claudeAssistant("tool-use", callBlock, {
      model: "claude-sonnet-4-6",
      extra: { ...base, timestamp: "2026-01-01T00:02:00Z" }
    })
  );
  const row = panel.getByRole("row", { name: /^Check / });
  await expect(row).toBeVisible({ timeout: 10_000 });
  const header = panel.getByRole("columnheader", { name: "Failed" });
  await header.getByRole("button").click();
  const first = row.getByRole("button", { name: "Check", exact: true });
  await first.focus();
  const resBlock = [{ type: "tool_result", tool_use_id: "check", is_error: true, content: "broke" }];
  await append(claudeUser("tool-result", resBlock, { ...base, timestamp: "2026-01-01T00:02:00.125Z" }));
  await expect(row.getByTitle("First failed result for Check")).toHaveText("1 (100%)", { timeout: 10_000 });
  await expect(header).toHaveAttribute("aria-sort", "descending");
  await expect(first).toBeFocused();
});
