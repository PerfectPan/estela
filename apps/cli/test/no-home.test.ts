import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import pkg from "../package.json" with { type: "json" };

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  homedir: () => {
    throw Object.assign(new Error("ENOENT: uv_os_homedir"), { code: "ENOENT" });
  }
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a system without a resolvable home directory", () => {
  it("still prints --version and --help", async () => {
    const { runCli } = await import("../src/entry/app.ts");
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((c) => (out.push(String(c)), true));
    expect([await runCli(["--version"]), await runCli(["--help"])]).toEqual([0, 0]);
    expect(out.join("")).toContain(`estela ${pkg.version}\n`);
    expect(out.join("")).toContain("Usage:");
  });
});
