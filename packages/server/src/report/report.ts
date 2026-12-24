import type {
  ExportReportInput,
  ExportReportResult,
  LoadedEvents,
  ReportLocale,
  ReportTrace,
  TraceStore
} from "@rivus/estela-core";
import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { homedir as homeDir } from "node:os";
import { join, parse, resolve } from "node:path";
import process from "node:process";
import { buildReport, loadedReport, REPORT_ELEMENT_ID } from "@rivus/estela-core";
import { errnoCode } from "../sessions/read-failure.ts";
import { homeRedaction, type HomeRedaction } from "../sessions/redaction.ts";
import { packReportHtml } from "./pack-for-file.ts";

const REPORT_MARKER = `<script type="application/json" id="${REPORT_ELEMENT_ID}">`;
const MAX_EXISTING_REPORT_BYTES = 128 * 1024 * 1024;
export type ExportReportOptions = { dir?: string; redact?: HomeRedaction };
export class ReportOutDirError extends Error {
  readonly path: string;
  constructor(path: string, detail: string) {
    super(detail);
    this.name = "ReportOutDirError";
    this.path = path;
  }
}

export const reportOf = (
  loaded: LoadedEvents,
  locale?: ReportLocale,
  redact: HomeRedaction = homeRedaction(homeDir())
): Promise<ReportTrace> => buildReport({ ...loaded, trace: loaded.trace, full: loaded.read, redact, locale });

const canonicalPath = (path: string): Promise<string> => realpath(path).catch(() => resolve(path));

/** Refuses `/`, cwd, home, symlinks, non-directories, and non-empty directories unless holding only a prior report `index.html`. */
export async function checkReportOutDir(rawOutDir: string, options?: { cwd?: string; home?: string }): Promise<string> {
  const [outDir, cwd, home] = [
    resolve(rawOutDir),
    resolve(options?.cwd ?? process.cwd()),
    resolve(options?.home ?? homeDir())
  ];
  const rejectForbidden = (path: string, checkCwd: string, checkHome: string): void => {
    const reason =
      path === parse(path).root
        ? "refusing to write a report to the filesystem root"
        : path === checkCwd
          ? "refusing to overwrite the working directory"
          : path === checkHome
            ? "refusing to overwrite the home directory"
            : undefined;
    if (reason) {
      throw new ReportOutDirError(outDir, reason);
    }
  };
  rejectForbidden(outDir, cwd, home);
  let stat;
  try {
    stat = await lstat(outDir);
  } catch (error) {
    if (errnoCode(error) === "ENOENT") {
      return outDir;
    }
    throw error;
  }
  if (stat.isSymbolicLink()) {
    throw new ReportOutDirError(outDir, "refusing to follow a symbolic link at --out-dir");
  }
  if (!stat.isDirectory()) {
    throw new ReportOutDirError(outDir, "path exists and is not a directory");
  }
  rejectForbidden(await canonicalPath(outDir), await canonicalPath(cwd), await canonicalPath(home));
  const entries = await readdir(outDir);
  if (entries.length === 0) {
    return outDir;
  }
  if (entries.length === 1 && entries[0] === "index.html") {
    const indexPath = join(outDir, "index.html");
    const indexStat = await lstat(indexPath);
    if (
      !indexStat.isSymbolicLink() &&
      indexStat.isFile() &&
      indexStat.size <= MAX_EXISTING_REPORT_BYTES &&
      (await readFile(indexPath, "utf8")).includes(REPORT_MARKER)
    ) {
      return outDir;
    }
  }
  throw new ReportOutDirError(outDir, "directory is not empty and is not an earlier Estela report");
}

async function emitReport(clientAssets: string, dir: string, report: ReportTrace): Promise<void> {
  const html = await packReportHtml(clientAssets, report);
  await mkdir(dir, { recursive: true });
  const staged = join(dir, `.index-${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(staged, html, { flag: "wx" });
    await rename(staged, join(dir, "index.html"));
  } catch (error) {
    await unlink(staged).catch(() => {});
    throw error;
  }
}
export async function writeReport(clientAssets: string, outDir: string, report: ReportTrace): Promise<void> {
  await emitReport(clientAssets, await checkReportOutDir(outDir), report);
}
const pad = (v: number): string => String(v).padStart(2, "0");
const stamp = (d: Date): string =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** @internal */
export async function reserveReportDir(dir: string, traceId: string, now: Date): Promise<string> {
  const base = resolve(dir, `estela-report-${traceId.replaceAll(/[^\w-]/g, "").slice(0, 8)}-${stamp(now)}`);
  for (let n = 1; ; n++) {
    const target = n === 1 ? base : `${base}-${n}`;
    try {
      await mkdir(target);
      return target;
    } catch (error) {
      if (errnoCode(error) !== "EEXIST") {
        throw error;
      }
    }
  }
}

export async function exportReport(
  clientAssets: string,
  store: TraceStore,
  input: ExportReportInput,
  options: ExportReportOptions = {},
  now = new Date()
): Promise<ExportReportResult> {
  const redact = options.redact ?? homeRedaction(homeDir());
  try {
    const report = await loadedReport(store, input.traceId, { redact, locale: input.locale });
    const outDir = await reserveReportDir(options.dir ?? process.cwd(), input.traceId, now);
    await emitReport(clientAssets, outDir, report);
    return { path: redact.text(join(outDir, "index.html")), included: report.events.length, total: report.total };
  } catch (error) {
    // No cause: it would carry the unredacted home path to the browser.
    throw new Error(redact.text(error instanceof Error ? error.message : String(error)));
  }
}
