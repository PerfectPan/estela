import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { claudeAssistant, claudeUser } from "../fixture-home.ts";
import { activePanel, buildReportFile, ctx, expect, test } from "./harness.ts";

const WS_HEADERS = {
  Connection: "Upgrade",
  Upgrade: "websocket",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
  "Sec-WebSocket-Version": "13"
};

function wsUpgradeStatus(base: string, origin: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(new URL("__ws", base), { method: "GET", headers: { ...WS_HEADERS, Origin: origin } });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on("error", reject).end();
  });
}

test("build report neutralizes hostile payloads, enforces SHA-256 CSP, and always redacts on file://", async ({
  page
}) => {
  const dir = await mkdtemp(join(ctx.root, "security-report-"));
  const home = ctx.homes.main.home;
  const secret = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF";
  const sessionPath = join(dir, "hostile.jsonl");
  const hostilePrompt = [
    '</script><script>window.__xss = "script-breakout"</script><!--',
    "<img src=x onerror=\"window.__xss='img'\">",
    "[click](javascript:window.__xss='link')",
    "\u001b]52;c;ZXZpbA==\u0007\u202E",
    secret,
    `${home}/secret-project`
  ].join(" ");
  const extra = { sessionId: "s-hostile", cwd: `${home}/secret-project` };
  try {
    const u = claudeUser("u-hostile", hostilePrompt, { ...extra, timestamp: "2026-01-01T00:00:00.000Z" });
    const aOpts = {
      requestId: "req-hostile",
      usage: { input_tokens: 10, output_tokens: 5 },
      extra: { ...extra, timestamp: "2026-01-01T00:00:01.000Z" }
    };
    const a = claudeAssistant("a-hostile", [{ type: "text", text: "<svg onload=\"window.__xss='svg'\">" }], aOpts);
    await writeFile(sessionPath, u + a, "utf8");
    const htmlPath = await buildReportFile(sessionPath, join(dir, "report"), { ESTELA_REDACT: "0" });
    const html = await readFile(htmlPath, "utf8");
    const csp = /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"/i.exec(html)?.[1];
    for (const d of ["default-src 'none'", "connect-src 'none'", "base-uri 'none'", "object-src 'none'"]) {
      expect(csp).toContain(d);
    }
    expect(csp).toMatch(/script-src 'sha256-[A-Za-z0-9+/]+=*'/);
    expect(html).not.toContain(secret);
    expect(html).not.toContain(home);

    await page.goto(pathToFileURL(htmlPath).href);
    await expect(page.getByTestId("ledger")).toBeVisible();
    await page.locator("[data-row-type=event]").first().click();
    await expect(activePanel(page)).toContainText("~/secret-project");
    await expect(activePanel(page)).toContainText("[redacted]");
    expect(await page.evaluate(() => Reflect.get(window, "__xss"))).toBeUndefined();
    await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--no-auth server rejects cross-port loopback origins and Origin: null on SSE and WebSocket", async ({
  launch
}) => {
  const server = await launch({ args: [ctx.homes.main.claudePlain, "--no-auth", "--no-open"] });
  for (const origin of ["http://localhost:3000", "null"]) {
    const sse = await fetch(`${server.base}__sse`, { headers: { Origin: origin } });
    expect(sse.status).toBe(403);
    await sse.body?.cancel();
    expect(await wsUpgradeStatus(server.base, origin)).toBe(403);
  }
  expect(await wsUpgradeStatus(server.base, new URL(server.base).origin)).toBe(101);
});
