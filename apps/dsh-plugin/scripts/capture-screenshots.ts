import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import type { Browser, Page } from "@playwright/test";
import { DSH_VERSION } from "../src/contract/channel.ts";
import * as H from "../test/dsh-harness.ts";
import { seedSession } from "../test/seed-session.mjs";

const exec = promisify(execFile);
const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)));
const MAX_WEBP = 400 * 1024;

async function captureWebp(page: Page, workDir: string, outDir: string, name: string) {
  await page.mouse.move(10, 10);
  await page.waitForTimeout(350);
  const [png, tmp, dest] = [join(workDir, `${name}.png`), join(workDir, `${name}.webp`), join(outDir, `${name}.webp`)];
  await page.screenshot({ path: png });
  let lastSize = 0;
  for (const q of [88, 82, 76, 70, 62]) {
    await exec("cwebp", ["-quiet", "-q", String(q), "-m", "6", png, "-o", tmp]);
    lastSize = (await fs.stat(tmp)).size;
    if (lastSize <= MAX_WEBP) {
      const staged = `${dest}.tmp`;
      try {
        await fs.copyFile(tmp, staged);
        await fs.rename(staged, dest);
      } catch (error) {
        await fs.rm(staged, { force: true });
        throw error;
      }
      return { path: dest, bytes: lastSize };
    }
  }
  throw new Error(`${dest} is ${lastSize} bytes, over the ${MAX_WEBP}-byte limit`);
}

async function openModelSawAfterCompaction(page: Page): Promise<void> {
  const ws = (s: string) => page.locator(`estela-workspace ${s}`);
  const rule = await ws("rect[data-marker=compaction]").first().boundingBox();
  if (!rule) {
    throw new Error("compaction marker not found on timeline");
  }
  const boxes = await ws("rect[data-marker=request]").evaluateAll((rs) => rs.map((r) => r.getBoundingClientRect()));
  const next = boxes.filter((b) => b.x > rule.x + rule.width / 2).toSorted((a, b) => a.x - b.x)[0];
  if (!next) {
    throw new Error("no request bar found after compaction marker");
  }
  await page.mouse.click(next.x + next.width / 2, next.y + next.height - 4);
  await ws('[data-testid="inspector"] [role=tab]').filter({ hasText: "Model saw" }).click();
  await ws('[data-testid="model-saw"]').waitFor({ state: "visible", timeout: 10_000 });
  await page.evaluate(() => {
    const ledger = document.querySelector("estela-workspace")?.shadowRoot?.querySelector('[data-testid="ledger"]');
    if (!ledger) {
      return;
    }
    const top = ledger.getBoundingClientRect().top;
    const clipped = Array.from(ledger.querySelectorAll("[role=listitem], [data-row-type]")).find((row) => {
      const r = row.getBoundingClientRect();
      return r.top < top - 0.5 && r.bottom > top + 0.5;
    });
    if (clipped) {
      ledger.scrollTop += Math.ceil(clipped.getBoundingClientRect().bottom - top);
    }
  });
  await page.waitForTimeout(200);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: "string", default: join(pluginDir, "screenshots") },
      "dsh-bin": { type: "string" },
      help: { type: "boolean", short: "h", default: false }
    }
  });
  if (values.help) {
    process.stdout.write(
      "Usage: node apps/dsh-plugin/scripts/capture-screenshots.ts [--out <dir>] [--dsh-bin <path>]\n"
    );
    return;
  }
  const outDir = resolve(values.out);
  await fs.mkdir(outDir, { recursive: true });
  const cwd = dirname(dirname(pluginDir));
  await exec("pnpm", ["--filter", "@rivus/dsh-estela...", "run", "build"], { cwd, maxBuffer: 16 * 1024 * 1024 });

  const tracker = new H.ProcessTracker();
  const rootTmp = await fs.mkdtemp(join(tmpdir(), "estela-dsh-shots-"));
  let browser: Browser | undefined;
  try {
    try {
      const [dshHome, rawFake] = [join(rootTmp, "dsh-home"), join(rootTmp, "fake-home")];
      await Promise.all([fs.mkdir(dshHome, { recursive: true }), fs.mkdir(rawFake, { recursive: true })]);
      const fakeHome = realpathSync(rawFake);
      const demoWs = join(fakeHome, "projects", "http-retry");
      await fs.mkdir(demoWs, { recursive: true });
      const env = H.createDshEnv(dshHome, fakeHome);
      const { dshBin, browser: activeBrowser } = await H.prepareDshSession({
        rootTmp,
        version: process.env.ESTELA_DSH_VERSION || DSH_VERSION,
        env,
        tracker,
        ...(values["dsh-bin"] ? { dshBin: resolve(values["dsh-bin"]) } : {}),
        onBrowser: (b) => void (browser = b)
      });
      const demo = seedSession({
        home: dshHome,
        cwd: demoWs,
        fixturePath: join(pluginDir, "test/fixtures/demo-session.v4.jsonl")
      });
      const results: Array<{ path: string; bytes: number }> = [];

      const runTheme = async (colorScheme: "light" | "dark", fn: (page: Page) => Promise<void>) => {
        await H.writeDshPatch(dshHome, colorScheme, "en");
        const dsh = await H.startDshWeb(dshBin, env, tracker);
        try {
          const opts = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "en-US", colorScheme };
          await H.withDshPage(
            activeBrowser,
            dsh.url,
            async (page) => {
              await H.openSidebarSession(page, demo.id, { selectEstela: true });
              await page
                .locator("estela-workspace rect[data-marker=compaction]")
                .first()
                .waitFor({ state: "visible", timeout: 10_000 });
              await fn(page);
            },
            opts
          );
        } finally {
          await dsh.stop();
        }
      };

      await runTheme("light", async (page) => {
        const ws = (s: string) => page.locator(`estela-workspace ${s}`);
        const inspTabs = ws('[data-testid="inspector"] [role=tab]');
        await openModelSawAfterCompaction(page);
        results.push(await captureWebp(page, rootTmp, outDir, "overview-light"));
        await inspTabs.filter({ hasText: "Compare" }).click();
        await ws('[data-testid="context-compare"]').waitFor({ state: "visible", timeout: 10_000 });
        await ws('[data-testid="compare-before-compaction"]').click();
        await page.waitForTimeout(250);
        await page.evaluate(() => {
          document
            .querySelector("estela-workspace")
            ?.shadowRoot?.querySelector('[data-testid="compare-entered"]')
            ?.scrollIntoView({ block: "start" });
        });
        await page.waitForTimeout(250);
        results.push(await captureWebp(page, rootTmp, outDir, "compare-light"));
        await ws("button")
          .filter({ hasText: /^Failures/ })
          .first()
          .click();
        await page.waitForTimeout(250);
        const failRow = ws('[data-testid="ledger"] [role=listitem]').filter({
          has: page.locator('[data-testid="failed-tool"]')
        });
        await failRow.first().click();
        await inspTabs.filter({ hasText: "Output" }).click();
        await page.waitForTimeout(300);
        results.push(await captureWebp(page, rootTmp, outDir, "tool-failure-light"));
      });

      await runTheme("dark", async (page) => {
        await openModelSawAfterCompaction(page);
        results.push(await captureWebp(page, rootTmp, outDir, "overview-dark"));
      });

      for (const item of results) {
        process.stdout.write(`${item.path} (${(item.bytes / 1024).toFixed(1)} KB)\n`);
      }
    } finally {
      try {
        await browser?.close();
      } finally {
        await tracker.cleanupAll();
      }
    }
  } finally {
    await fs.rm(rootTmp, { recursive: true, force: true });
  }
}

await main();
