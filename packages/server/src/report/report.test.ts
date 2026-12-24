import type { LoadedEvents, ReportTrace } from "@rivus/estela-core";
import type { HomeRedaction } from "../sessions/redaction.ts";
import { createHash } from "node:crypto";
import { link, mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { tempBag, traceOf, userEv } from "../../test/support/helpers.ts";
import { packReportHtml } from "./pack-for-file.ts";
import { checkReportOutDir, reportOf, ReportOutDirError, reserveReportDir, writeReport } from "./report.ts";

const bag = tempBag("at-rep-");
afterEach(() => bag.clean());

const fakeRep = (title: string): ReportTrace => ({
  trace: traceOf([], { session: { id: "s", title }, capabilities: [], agents: [] }),
  summary: { turns: 0, requests: 0, failedTools: 0, compactions: 0, subagents: 0 },
  events: [],
  total: 0,
  truncated: false
});

describe("report packing, directory safety, and reportOf", () => {
  it("enforces sha256 CSP, removes <base>, escapes XSS closers, validates output dirs, and honors maxString/floor log", async () => {
    const assetsDir = await bag.dir();
    await mkdir(join(assetsDir, "assets"));
    const hash = createHash("sha256").update('console.log("ok<\\/script><\\!--")', "utf8").digest("base64");
    await writeFile(join(assetsDir, "assets/index.js"), 'console.log("ok</script><!--")');
    await writeFile(join(assetsDir, "assets/index.css"), "body{color:#fff}");
    const tpl =
      '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'" /><base href="./" /><link rel="stylesheet" crossorigin href="./assets/index.css"></head><body><script type="module" crossorigin src="./assets/index.js"></script></body></html>';
    await writeFile(join(assetsDir, "index.html"), tpl);
    const packed = await packReportHtml(assetsDir, fakeRep("</script><!--<script>alert(1)</script>"));
    expect(packed).toContain(`script-src 'sha256-${hash}'`);
    expect(packed).toContain("connect-src 'none'");
    expect(packed).not.toContain("<base ");
    expect(packed).toContain("<\\/script><\\u0021--<script>");

    const rebuildDir = join(await bag.dir(), "rebuild");
    const backup = join(await bag.dir(), "backup.html");
    await writeReport(assetsDir, rebuildDir, fakeRep("first-report"));
    await link(join(rebuildDir, "index.html"), backup);
    await writeReport(assetsDir, rebuildDir, fakeRep("second-report"));
    expect(await readFile(backup, "utf8")).toContain("first-report");
    expect(await readFile(join(rebuildDir, "index.html"), "utf8")).toContain("second-report");

    await writeFile(join(assetsDir, "assets/chunk.js"), "export const x = 1");
    await expect(packReportHtml(assetsDir, fakeRep("ok"))).rejects.toThrow("scripts besides its entry");

    const root = await bag.dir();
    const [cwd, home] = [join(root, "cwd"), join(root, "home")];
    await Promise.all([mkdir(cwd), mkdir(home), mkdir(join(root, "empty")), mkdir(join(root, "earlier"))]);
    const opts = { cwd, home };
    await writeFile(join(root, "earlier/index.html"), '<script type="application/json" id="report-trace">{}</script>');
    for (const sub of ["new", "empty", "earlier"]) {
      expect(await checkReportOutDir(join(root, sub), opts)).toBe(join(root, sub));
    }

    const [victim, foreign, subCwd] = [join(root, "victim"), join(root, "foreign"), join(root, "real/sub")];
    await Promise.all([mkdir(victim), mkdir(foreign), mkdir(subCwd, { recursive: true })]);
    await writeFile(join(victim, "important.txt"), "keep");
    await writeFile(join(foreign, "index.html"), "<h1>site</h1>");
    await writeFile(join(root, "file.txt"), "x");
    await symlink(join(root, "empty"), join(root, "link"));
    await symlink(join(root, "real"), join(root, "plink"));
    await expect(checkReportOutDir(victim, opts)).rejects.toThrow(ReportOutDirError);
    expect(await readFile(join(victim, "important.txt"), "utf8")).toBe("keep");
    const badDirs: [string, { cwd: string; home: string }, string][] = [
      [foreign, opts, "not an earlier Estela report"],
      [parse(root).root, opts, "filesystem root"],
      [cwd, opts, "working directory"],
      [home, opts, "home directory"],
      [join(root, "file.txt"), opts, "not a directory"],
      [join(root, "link"), opts, "symbolic link"],
      [join(root, "plink/sub"), { cwd: subCwd, home }, "working directory"]
    ];
    for (const [p, o, msg] of badDirs) {
      await expect(checkReportOutDir(p, o)).rejects.toThrow(msg);
    }

    const res = await reserveReportDir(root, "0a1b2c3d-and!other", new Date(2026, 0, 2, 3, 4, 5));
    expect(res).toBe(join(root, "estela-report-0a1b2c3d-20260102-030405"));
    expect(await readdir(res)).toEqual([]);
    await expect(reserveReportDir(join(root, "missing"), "0a1b2c3d", new Date())).rejects.toThrow("ENOENT");

    const makeLoaded = (n: number, text: string): LoadedEvents => {
      const events = Array.from({ length: n }, (_, i) => ({
        ...userEv(`e${i}`, i, text),
        original: { id: `e${i}`, text }
      }));
      return {
        trace: traceOf(events, { capabilities: [] }),
        read: async (ids) =>
          ids.map((id) => ({ ...events.find((x) => x.id === id)!, originalStatus: "available" as const }))
      };
    };
    const plain: HomeRedaction = { value: (v) => v, text: (t) => t, homes: [] };
    const capped = await reportOf({ ...makeLoaded(2, "x".repeat(1000)), maxString: 320 }, undefined, plain);
    expect(capped.trace.view?.maxString).toBe(320);
    const log = vi.fn<(l: string) => void>();
    const huge = await reportOf({ ...makeLoaded(40_000, "x".repeat(300)), log }, undefined, plain);
    expect(huge.trace.view).toMatchObject({ fitted: true, withinBudget: false });
    expect(log).toHaveBeenCalledTimes(1);
  });
});
