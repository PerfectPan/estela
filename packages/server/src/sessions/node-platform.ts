import type { Platform } from "@rivus/agent-kit/platform";
import { createNodePlatform } from "@rivus/agent-kit/node";
import { constants as zlibConstants, zstdDecompressSync } from "node:zlib";
import * as z from "zod/mini";
import type { ShellPlatform } from "./load.ts";
import { errnoCode } from "./read-failure.ts";

const MAX_DECOMPRESSED_BYTES = 512 * 1024 * 1024;
export const MAX_CANONICAL_TRACE_MB = 256;
export const MAX_CANONICAL_TRACE_BYTES = MAX_CANONICAL_TRACE_MB * 1024 * 1024;
const zstdFrameResult = z.object({ buffer: z.instanceof(Uint8Array), engine: z.object({ bytesWritten: z.number() }) });
const limitMessage = (maxBytes: number): string => {
  const mb = maxBytes / (1024 * 1024);
  return `compressed session exceeds the ${Number.isInteger(mb) && mb >= 1 ? `${mb} MB` : `${maxBytes}-byte`} decompression limit`;
};
const startsFrame = (b: Uint8Array): boolean => {
  if (b.length < 4) {
    return false;
  }
  const magic = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true);
  return magic === 0xfd2fb528 || (magic & 0xfffffff0) === 0x184d2a50;
};

/** @internal */
export function decompressZstdBounded(bytes: Uint8Array, maxBytes = MAX_DECOMPRESSED_BYTES): Uint8Array {
  const chunks: Uint8Array[] = [];
  let [offset, totalBytes] = [0, 0];
  while (offset < bytes.length) {
    const remaining = bytes.subarray(offset);
    if (offset > 0 && !startsFrame(remaining)) {
      break;
    }
    let raw: unknown;
    try {
      // `maxOutputLength` must be >= 1; +1 rejects any overrun while still allowing an empty trailing frame.
      raw = zstdDecompressSync(remaining, {
        info: true,
        finishFlush: zlibConstants.ZSTD_e_flush,
        maxOutputLength: Math.max(0, maxBytes - totalBytes) + 1
      });
    } catch (error) {
      throw errnoCode(error) === "ERR_BUFFER_TOO_LARGE" ? new Error(limitMessage(maxBytes)) : error;
    }
    const parsed = z.safeParse(zstdFrameResult, raw);
    if (!parsed.success) {
      throw new Error("Zstandard decompression did not return frame metadata");
    }
    const { buffer, engine } = parsed.data;
    if (engine.bytesWritten <= 0 || engine.bytesWritten > remaining.length) {
      throw new Error("Zstandard decompression did not consume a valid input range");
    }
    if ((totalBytes += buffer.byteLength) > maxBytes) {
      throw new Error(limitMessage(maxBytes));
    }
    chunks.push(buffer);
    offset += engine.bytesWritten;
  }
  return Buffer.concat(chunks);
}

const wrapDecompress =
  (base: NonNullable<Platform["decompress"]>): NonNullable<Platform["decompress"]> =>
  (format, bytes) => {
    const kind: string = format;
    return kind === "zstd" ? decompressZstdBounded(bytes) : base(format, bytes);
  };
const wrapSqlite = (base: NonNullable<Platform["sqlite"]>): NonNullable<Platform["sqlite"]> => ({
  open(path, options) {
    const db = base.open(path, options);
    if (options?.readonly) {
      // Guard against schema triggers/views on read-only opens.
      db.exec("PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON;");
    }
    return db;
  }
});
const hardenedPlatforms = new WeakMap<ShellPlatform, ShellPlatform>();
export function hardenPlatform(platform: ShellPlatform): ShellPlatform {
  const existing = hardenedPlatforms.get(platform);
  if (existing) {
    return existing;
  }
  const wrapped: ShellPlatform = {
    ...platform,
    ...(platform.decompress ? { decompress: wrapDecompress(platform.decompress) } : {}),
    ...(platform.sqlite ? { sqlite: wrapSqlite(platform.sqlite) } : {})
  };
  hardenedPlatforms.set(platform, wrapped);
  hardenedPlatforms.set(wrapped, wrapped);
  return wrapped;
}
export const createShellPlatform = (options?: Parameters<typeof createNodePlatform>[0]): ShellPlatform =>
  hardenPlatform(createNodePlatform(options));
