import { join } from "node:path";
import { activePanel, ctx, expect, openWorkspace, test, writeTranscriptFixture } from "./harness.ts";

test("bottlenecks: rank whole-session tools, jump through filters/lanes, and return focus on Escape", async ({
  page,
  launch
}) => {
  const file = join(ctx.root, "bottlenecks.trace.json");
  const childReq = { model: "no-such-price", durationMs: 375, usage: { inputTokens: 20_000, outputTokens: 30 } };
  const rows: [string, string, number, Record<string, unknown>, string?][] = [
    ["u", "user", 10, { text: "Investigate slowdown" }],
    ["r", "request", 50, { model: "claude-sonnet-4-5-20250929", usage: { inputTokens: 10_000, outputTokens: 2000 } }],
    ["orphan", "tool_result", 70, { callId: "shared", output: "unrelated", isError: true }],
    ["spawn", "tool_call", 100, { callId: "spawn", name: "Task" }],
    ["big", "tool_call", 200, { callId: "big", name: "Run", args: { cmd: "list all" } }],
    ["long", "tool_result", 300, { callId: "big", output: `${"x".repeat(5000)}end of full output` }],
    ["slow", "tool_call", 400, { callId: "shared", name: "Run", args: { cmd: "sync files" } }],
    ["child", "request", 450, childReq, "worker"],
    ["read", "tool_call", 500, { callId: "shared", name: "Read" }, "worker"],
    ["nested", "tool_result", 650, { callId: "shared", output: "树" }, "worker"],
    ["total", "request", 850, { granularity: "turn", usage: { inputTokens: 50_000 }, durationMs: 9999 }],
    ["pending", "tool_call", 900, { callId: "pending", name: "Run" }],
    ["wait", "tool_call", 920, { callId: "wait", name: "Wait" }],
    ["done", "tool_result", 1000, { callId: "spawn", output: "ok" }],
    ["failed", "tool_result", 1900, { callId: "shared", isError: true, output: "sync failed" }]
  ];
  const agents = [{ id: "main" }, { id: "worker", parentId: "main", spawnEventId: "spawn", title: "Worker" }];
  const events = rows.map(([id, kind, ts, payload, agentId]) => ({
    id,
    kind,
    ts,
    payload,
    ...(agentId ? { agentId } : {})
  }));
  await writeTranscriptFixture(
    file,
    { id: "bottlenecks", capabilities: ["requests", "usage", "subagents"], agents },
    events
  );
  await openWorkspace(page, launch, file);
  const selected = page.getByTestId("ledger").locator("[data-selected=true]");
  const toggle = page.getByRole("button", { name: "Bottlenecks" });
  const panel = page.getByRole("region", { name: "Bottlenecks" });

  await page.getByRole("radio", { name: "Requests", exact: true }).click();
  await page.getByTestId("brush-to").press("Shift+ArrowLeft");
  await toggle.click();
  for (const msg of [
    "Unpaired results (1) include 1 marked failed",
    "1 of 2 requests unpriced",
    "Excludes turn and session totals (1)"
  ]) {
    await expect(panel).toContainText(msg);
  }

  const table = panel.getByRole("table", { name: "Tool calls" });
  const run = table.getByRole("row", { name: /^Run / });
  await expect(run.getByRole("cell")).toHaveText([
    "3",
    "2",
    "1 (50%)",
    "2",
    "1.6 sec",
    "800 ms",
    "1.5 sec",
    "4.1 kB*",
    "4.1 kB*"
  ]);
  const slowest = table.getByRole("button", { name: "Slowest", exact: true });
  await slowest.click();
  await slowest.click();
  await expect(table.getByRole("rowheader")).toHaveText(["Read", "Task", "Run", "Wait"]);

  await run.getByTitle("First failed result for Run").click();
  await expect(selected).toHaveId("ledger-row-e%3Aslow");
  await expect(activePanel(page)).toContainText("sync failed");
  await run.getByTitle("Largest visible output from Run").click();
  await expect(activePanel(page)).toContainText("end of full output");
  await panel.getByTitle("Largest visible output from Read").click();
  await expect(activePanel(page)).toContainText("树");
  await panel.getByRole("button", { name: /375 ms/ }).click();
  await expect(activePanel(page)).toContainText("no-such-price");
  const cost = panel.getByRole("button", { name: /\$0\.06/ });
  await cost.click();
  await expect(selected).toHaveId("ledger-row-e%3Ar");
  await cost.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(panel).toHaveCount(0);
});
