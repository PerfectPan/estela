import { createHash, timingSafeEqual } from "node:crypto";
import { isLoopbackHost } from "./host.ts";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

function isLoopbackUrl(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Identity check for `--mcp`: refuses non-loopback `Host` (DNS rebinding) and non-loopback `Origin`
 * headers, then compares the `Bearer` token via constant-time SHA-256 digests.
 */
export function mcpAuthorization(token: string): (request: Request) => boolean {
  const expected = digest(token);
  return (request) => {
    const host = request.headers.get("host");
    if (host !== null && /[@/\\,\s]/.test(host)) {
      return false;
    }
    if (!isLoopbackUrl(host === null ? request.url : `http://${host}`)) {
      return false;
    }
    const origin = request.headers.get("origin");
    if (origin !== null && !isLoopbackUrl(origin)) {
      return false;
    }
    const given = /^Bearer (\S+)$/i.exec(request.headers.get("authorization")?.trim() ?? "")?.[1];
    return given !== undefined && timingSafeEqual(digest(given), expected);
  };
}
