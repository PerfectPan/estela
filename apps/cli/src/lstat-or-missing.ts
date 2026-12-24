import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { errnoCode } from "@rivus/estela-server";

/** Calls `lstat(path)` and returns `undefined` when the entry does not exist (`ENOENT`). */
export const lstatOrMissing = (path: string): Promise<Stats | undefined> =>
  lstat(path).catch((error) => {
    if (errnoCode(error) === "ENOENT") {
      return undefined;
    }
    throw error;
  });
