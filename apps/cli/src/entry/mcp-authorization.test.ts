import { describe, expect, it } from "vite-plus/test";
import { mcpAuthorization } from "./mcp-authorization.ts";

const allows = mcpAuthorization("the-token");
const req = (headers: Record<string, string>, url = "http://localhost:7392/__estela/__mcp") =>
  new Request(url, { method: "POST", headers });
const AUTH = { authorization: "Bearer the-token" };

describe("mcpAuthorization", () => {
  it("accepts valid bearer tokens with no Origin or loopback Origin/Host", () => {
    expect([allows(req(AUTH)), allows(req({ authorization: "  bearer the-token  " }))]).toEqual([true, true]);
    const origins = ["http://localhost:7392", "http://127.0.0.1:7392", "http://[::1]:7392"];
    const hosts = ["localhost:7392", "127.0.0.1:7392", "[::1]:7392"];
    expect(origins.every((origin) => allows(req({ origin, ...AUTH })))).toBe(true);
    expect(hosts.every((host) => allows(req({ host, ...AUTH })))).toBe(true);
  });

  it("rejects non-loopback Host/Origin and missing, empty, or wrong tokens", () => {
    const badHosts = [
      "rebound.example:7392",
      "localhost.evil.example:7392",
      "127.0.0.1.nip.io:7392",
      "not a host",
      "a@localhost:7392",
      "localhost/x",
      "evil.example, localhost"
    ];
    const badOrigins = [
      "http://evil.example",
      "http://rebound.example:7392",
      "http://localhost.evil.example",
      "http://127.0.0.1.nip.io",
      "null",
      "not a url"
    ];
    const badAuth = [undefined, "", "Bearer", "Bearer ", "Basic the-token", "Bearer the-tokens", "Bearer x y"];
    expect(badHosts.every((host) => !allows(req({ host, ...AUTH })))).toBe(true);
    expect(allows(req(AUTH, "http://rebound.example:7392/__estela/__mcp"))).toBe(false);
    expect(badOrigins.every((origin) => !allows(req({ origin, ...AUTH })))).toBe(true);
    expect(badAuth.every((a) => !allows(req(a === undefined ? {} : { authorization: a })))).toBe(true);
  });
});
