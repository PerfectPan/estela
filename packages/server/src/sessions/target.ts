import { createHash } from "node:crypto";
import { basename } from "node:path";
import process from "node:process";
import type { SessionTarget } from "@rivus/agent-kit/transcript";

export const toKitPath = (path: string, platform: NodeJS.Platform = process.platform): string =>
  platform === "win32" ? path.replaceAll("\\", "/") : path;

/** Opaque 24-hex hash of `agent\0toKitPath(path)\0sessionId`; URLs and the session index persist this exact input. */
export const traceIdOf = (target: { agent: string; path: string; sessionId?: string }): string =>
  createHash("sha256")
    .update(target.agent)
    .update("\0")
    .update(toKitPath(target.path))
    .update("\0")
    .update(target.sessionId ?? "")
    .digest("hex")
    .slice(0, 24);

export function parseSessionTarget(input: string): SessionTarget {
  const hash = input.lastIndexOf("#");
  if (hash <= 0) {
    return { path: input };
  }
  const sessionId = input.slice(hash + 1);
  return sessionId ? { path: input.slice(0, hash), sessionId } : { path: input.slice(0, hash) };
}

export const sessionTargetLabel = (target: SessionTarget): string =>
  target.sessionId ? `${target.path}#${target.sessionId}` : target.path;

export const oneLine = (text: string): string =>
  text
    .replace(/\p{Cf}+/gu, "")
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

export const projectName = (cwd: string | undefined): string | undefined =>
  cwd ? basename(cwd) || undefined : undefined;
