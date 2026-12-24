import type { Platform } from "@rivus/agent-kit/platform";
import type { SessionAdapters, SessionPlatform } from "@rivus/agent-kit/sessions";
import type { SessionTarget } from "@rivus/agent-kit/transcript";
import type { Trace } from "@rivus/estela-kernel";
import { loadTranscript } from "@rivus/agent-kit/transcript";
import { isCanonicalTraceFile, isTrace, readRange } from "@rivus/estela-kernel";
import { sessionProviders } from "./adapters.ts";
import { hardenPlatform, MAX_CANONICAL_TRACE_BYTES, MAX_CANONICAL_TRACE_MB } from "./node-platform.ts";
import { loadErrorMessage } from "./read-failure.ts";
import { sessionTargetLabel } from "./target.ts";
import { transcriptToTrace } from "./transcript-trace.ts";

export type ShellPlatform = SessionPlatform & Pick<Platform, "env" | "home">;

export type LoadSessionOptions = {
  platform: ShellPlatform;
  adapters?: SessionAdapters;
  signal?: AbortSignal;
  onProgress?: (bytes: number) => void;
};

export async function loadSession(target: SessionTarget, options: LoadSessionOptions): Promise<Trace> {
  const platform = hardenPlatform(options.platform);
  const { fs } = platform;
  try {
    if (await isCanonicalTraceFile(target.path, fs)) {
      const stat = await fs.stat(target.path, { followSymlinks: true });
      if (stat && stat.size > MAX_CANONICAL_TRACE_BYTES) {
        throw new Error(
          `${sessionTargetLabel(target)}: canonical trace file exceeds the ${MAX_CANONICAL_TRACE_MB} MB limit`
        );
      }
      const bytes = await readRange(fs, target.path);
      options.onProgress?.(bytes.byteLength);
      const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (isTrace(value)) {
        return value;
      }
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }
  const loaded = await loadTranscript(platform, target, {
    ...(options.adapters ? { providers: sessionProviders(options.adapters) } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {})
  });
  if (!loaded.ok) {
    throw new Error(loadErrorMessage(loaded.error, sessionTargetLabel(target)));
  }
  return transcriptToTrace(loaded.value);
}
