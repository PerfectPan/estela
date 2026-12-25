import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import * as z from "zod/mini";

const cliDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const compaction = join(cliDir, "../../fixtures/sessions/claude-code/conformance/compaction/session.jsonl");
const reportSchema = z.object({
  trace: z.object({ events: z.array(z.object({ id: z.string() })), sourceFiles: z.optional(z.array(z.string())) }),
  events: z.array(z.object({ id: z.string(), original: z.optional(z.unknown()) })),
  total: z.number(),
  truncated: z.boolean()
});

function buildReport(path: string, outDir: string) {
  return new Promise<{ code: number; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ["bin.mjs", "build", path, "--out-dir", outDir], {
      cwd: cliDir,
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, ESTELA_REDACT: "0" }
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => void (stderr += String(chunk)));
    child.on("error", reject).on("close", (code) => resolve({ code: code ?? 1, stderr }));
  });
}

const extractReport = (html: string) =>
  z.parse(
    reportSchema,
    JSON.parse(/<script type="application\/json" id="report-trace">(.*?)<\/script>/s.exec(html)![1]!)
  );

describe("report site", () => {
  it("warns on stderr when view exceeds budget at the 256-character floor", async () => {
    const dir = await mkdtemp(join(tmpdir(), "at-m5-budget-"));
    try {
      const text = "x".repeat(300);
      const file = join(dir, "big.trace.json");
      const evs = Array.from(
        { length: 40_000 },
        (_, i) =>
          `{"id":"e${i}","seq":${i},"ts":${i + 1},"kind":"user","payload":{"text":"${text}"},"source":{"file":"log.jsonl","offset":0,"length":1,"line":1},"original":{"id":"e${i}","text":"${text}"}}`
      ).join(",");
      const doc = `{"schema":"estela","agent":"test","session":{"id":"s"},"capabilities":[],"agents":[{"id":"main"}],"events":[${evs}],"skipped":[]}`;
      await writeFile(file, doc);
      const { code, stderr } = await buildReport(file, join(dir, "out"));
      expect(code).toBe(0);
      expect(stderr).toContain("bytes at the 256-character floor, over the 11934464-byte budget");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("aliases home-directory event ids and ships one always-redacted self-contained index.html", async () => {
    const dir = await mkdtemp(join(tmpdir(), "at-m5-report-"));
    try {
      const sFile = join(dir, "session.jsonl");
      const base = { sessionId: "s-ids", version: "2.0.0", cwd: join(homedir(), "work/anywhere") };
      const u = {
        ...base,
        type: "user",
        uuid: join(homedir(), "ids/prompt"),
        timestamp: "2026-02-01T00:00:00.000Z",
        message: { role: "user", content: "list" }
      };
      const aMsg = {
        role: "assistant",
        model: "claude-sonnet-4-5-20250929",
        id: "m",
        stop_reason: "end_turn",
        usage: { input_tokens: 7, output_tokens: 3 },
        content: [{ type: "text", text: "two files" }]
      };
      const a = {
        ...base,
        type: "assistant",
        uuid: join(homedir(), "ids/reply"),
        requestId: "req-ids",
        timestamp: "2026-02-01T00:00:01.000Z",
        message: aMsg
      };
      await writeFile(sFile, `${JSON.stringify(u)}\n${JSON.stringify(a)}\n`);

      const [aliasOut, compOut] = [join(dir, "alias-out"), join(dir, "comp-out")];
      const [r1, r2] = await Promise.all([buildReport(sFile, aliasOut), buildReport(compaction, compOut)]);
      expect([r1.code, r2.code]).toEqual([0, 0]);

      const aliasHtml = await readFile(join(aliasOut, "index.html"), "utf8");
      expect(aliasHtml).not.toContain(homedir());
      const alias = extractReport(aliasHtml);
      expect(alias.events.map((e) => e.id)).toEqual(alias.trace.events.map((e) => e.id));
      expect([alias.events.length, alias.events.every((e) => e.original !== undefined)]).toEqual([alias.total, true]);
      expect(alias.trace.events.filter((e) => e.id.startsWith("@e")).map((e) => e.id)).toEqual(["@e0", "@e2"]);

      expect(await readdir(compOut)).toEqual(["index.html"]);
      const compHtml = await readFile(join(compOut, "index.html"), "utf8");
      expect(compHtml).not.toContain(homedir());
      expect(compHtml).not.toMatch(/<script[^>]+src=|<link rel="stylesheet"|url\(\.\//);
      expect(compHtml).toContain('<script type="module">');
      const comp = extractReport(compHtml);
      expect([comp.total, comp.truncated]).toEqual([comp.trace.events.length, false]);
      expect(comp.events.every((e) => e.original !== undefined)).toBe(true);
      if (compaction.startsWith(homedir())) {
        expect(comp.trace.sourceFiles?.[0]).toMatch(/^~\//);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
