import { stripVTControlCharacters } from "node:util";
import { createAuthBanner } from "devframe/recipes/interactive-auth";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { isListenFailure } from "../failure.ts";
import { discoveredForPick, resolveAuthBannerUrl, sanitizeAuthBannerInfo, withoutListenDiagnostic } from "./dev.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("dev helpers", () => {
  it("resolves discoveredForPick and maps auth banner URLs under /__estela/", async () => {
    await expect(discoveredForPick({ discovered: async () => {} })).resolves.toBeUndefined();
    expect([
      resolveAuthBannerUrl("http://localhost:7392", "localhost"),
      resolveAuthBannerUrl("http://localhost:7392", "0.0.0.0"),
      resolveAuthBannerUrl("http://localhost:7392", "::")
    ]).toEqual(["http://localhost:7392/__estela/", "http://127.0.0.1:7392/__estela/", "http://[::1]:7392/__estela/"]);
  });

  it("sanitizes auth banner requester fields and filters DF0052 listen warnings", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const url = "http://127.0.0.1:7392/__estela/#devframe_otp=123456";
    createAuthBanner()(
      sanitizeAuthBannerInfo({
        code: "123456",
        url,
        expireAt: Date.now() + 60_000,
        requester: {
          ua: "Chrome\n│ auth code  000000\x1b[31m\x1b]0;pwn\x07",
          origin: "http://evil\u202E.example\r\nforged: line"
        }
      })
    );
    const rendered = String(log.mock.calls[0]?.[0] ?? "");
    expect(rendered).toContain(url);
    expect(["\x1b[31m", "\x1b]0;", "\u202E"].every((b) => !rendered.includes(b))).toBe(true);
    const lines = stripVTControlCharacters(rendered).split("\n");
    expect(lines.filter((l) => l.trimStart().startsWith("│ auth code"))).toHaveLength(1);
    expect(lines.some((l) => l.includes("ua") && l.includes("000000"))).toBe(true);
    expect(lines.some((l) => l.includes("origin") && l.includes("forged: line"))).toBe(true);
    expect(lines.some((l) => l.trimStart().startsWith("forged: line"))).toBe(false);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      withoutListenDiagnostic(async () => {
        console.warn("\x1b[31m[DF0052]\x1b[39m Failed to listen on 127.0.0.1:9999");
        console.warn("unrelated notice");
        throw { code: "DF0052" };
      }, isListenFailure)
    ).rejects.toEqual({ code: "DF0052" });
    expect(warn.mock.calls).toEqual([["unrelated notice"]]);
    warn.mockClear();
    await expect(
      withoutListenDiagnostic(async () => {
        console.warn("[DF0052] unexpected");
        throw new Error("other");
      }, isListenFailure)
    ).rejects.toThrow("other");
    expect(warn).toHaveBeenCalledWith("[DF0052] unexpected");
  });
});
