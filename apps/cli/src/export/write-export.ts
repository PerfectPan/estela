import type { Trace } from "@rivus/estela-kernel";
import type { FileHandle } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, mkdir, open, rename, rm } from "node:fs/promises";
import { homedir as homeDir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { redactText } from "@rivus/agent-kit/redact";
import { snapshotPricing, toAtif, toOtlp, toOtlpStream } from "@rivus/estela-kernel";
import { errnoCode, homeRedaction } from "@rivus/estela-server";
import { lstatOrMissing } from "../lstat-or-missing.ts";
import { writeJson } from "./write-json.ts";

export type ExportFormat = "atif" | "otlp";

const LINK_UNSUPPORTED = new Set(["EPERM", "EXDEV", "ENOTSUP", "ENOSYS", "EOPNOTSUPP", "EINVAL"]);

export class ExportPathError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(message);
    this.name = "ExportPathError";
    this.path = path;
  }
}

const candidatePath = (sessionId: string, format: ExportFormat, attempt: number): string =>
  resolve(
    process.cwd(),
    `estela-${sessionId.replaceAll(/[^\w-]/g, "").slice(0, 8) || "session"}${attempt === 1 ? "" : `-${attempt}`}.${format}.json`
  );

/** @internal */
export const exportOf = (trace: Trace, format: ExportFormat): unknown =>
  format === "atif" ? toAtif(trace, { pricing: snapshotPricing() }) : toOtlp(trace);

/** @internal */
export const defaultExportPath = (sessionId: string, format: ExportFormat): string =>
  candidatePath(sessionId, format, 1);

const quietly = (step: Promise<unknown>): Promise<void> =>
  step.then(
    () => undefined,
    () => undefined
  );
const removeTmp = (path: string): Promise<void> => quietly(rm(path, { force: true }));

async function stageExportFile(dir: string, write: (handle: FileHandle) => Promise<void>): Promise<string> {
  let tempPath: string | undefined;
  let handle: FileHandle | undefined;
  for (let i = 0; i < 16 && !handle; i += 1) {
    const candidate = join(dir, `.estela-export-${randomBytes(8).toString("hex")}.tmp`);
    try {
      handle = await open(candidate, "wx");
      tempPath = candidate;
    } catch (error) {
      if (errnoCode(error) !== "EEXIST") {
        throw error;
      }
    }
  }
  if (!handle || !tempPath) {
    throw new Error(`Could not create a temporary export file in ${dir}`);
  }
  let closed = false;
  try {
    await write(handle);
    closed = true;
    await handle.close();
    return tempPath;
  } catch (error) {
    if (!closed) {
      await quietly(handle.close());
    }
    await removeTmp(tempPath);
    throw error;
  }
}

async function publishUnique(tempPath: string, candidate: string): Promise<boolean> {
  try {
    await link(tempPath, candidate);
    return true;
  } catch (error) {
    const code = errnoCode(error);
    if (code === "EEXIST") {
      return false;
    }
    if (code && LINK_UNSUPPORTED.has(code)) {
      try {
        await copyFile(tempPath, candidate, constants.COPYFILE_EXCL);
        return true;
      } catch (copyError) {
        if (errnoCode(copyError) === "EEXIST") {
          return false;
        }
        throw copyError;
      }
    }
    throw error;
  }
}

async function assertExplicitTarget(path: string, home: string): Promise<void> {
  const stats = await lstatOrMissing(path);
  if (!stats) {
    return;
  }
  const shown = redactText(path, { home });
  if (stats.isSymbolicLink()) {
    throw new ExportPathError(path, `Refusing to write export through symbolic link: ${shown}`);
  }
  if (stats.isDirectory()) {
    throw new ExportPathError(path, `Export path is a directory: ${shown}`);
  }
  if (!stats.isFile()) {
    throw new ExportPathError(path, `Export path is not a regular file: ${shown}`);
  }
}

export async function writeExport(
  trace: Trace,
  format: ExportFormat,
  outFile: string | undefined,
  redacts: boolean
): Promise<string> {
  const home = homeDir();
  const value = format === "atif" ? toAtif(trace, { pricing: snapshotPricing() }) : toOtlpStream(trace);
  const redaction = redacts ? homeRedaction(home) : undefined;
  const write = async (handle: FileHandle): Promise<void> => {
    await writeJson(handle, value, { redaction });
    await handle.writeFile("\n", "utf8");
  };
  const target = outFile === undefined ? defaultExportPath(trace.session.id, format) : resolve(outFile);
  const dir = dirname(target);
  await mkdir(dir, { recursive: true });
  if (outFile !== undefined) {
    await assertExplicitTarget(target, home);
  }
  const tempPath = await stageExportFile(dir, write);
  try {
    if (outFile === undefined) {
      for (let attempt = 1; attempt <= 10_000; attempt += 1) {
        const candidate = candidatePath(trace.session.id, format, attempt);
        // Windows' exclusive-create calls can follow a dangling symlink; skip any existing entry first.
        if (!(await lstatOrMissing(candidate)) && (await publishUnique(tempPath, candidate))) {
          await removeTmp(tempPath);
          return redactText(candidate, { home });
        }
      }
      throw new ExportPathError(target, `No unused export filename available near ${redactText(target, { home })}`);
    }
    await assertExplicitTarget(target, home);
    await rename(tempPath, target);
    return redactText(target, { home });
  } catch (error) {
    await removeTmp(tempPath);
    const code = errnoCode(error);
    if (outFile !== undefined && (code === "EISDIR" || code === "ENOTDIR")) {
      throw new ExportPathError(target, `Export path is a directory: ${redactText(target, { home })}`);
    }
    throw error;
  }
}
