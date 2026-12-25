import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  canonicalizeHost,
  createServerOriginGate,
  dialableOrigin,
  isLoopbackHost,
  isWildcardHost,
  secureDevframeDir,
  unbracketHost
} from "./host.ts";

describe("host predicates, dialableOrigin, and createServerOriginGate", () => {
  it("normalizes hosts, classifies loopback/wildcard hosts, and computes dialable origins", () => {
    expect([unbracketHost(" [::1] "), unbracketHost("LOCALHOST")]).toEqual(["::1", "localhost"]);
    expect([canonicalizeHost("[::1]"), canonicalizeHost("0:0:0:0:0:0:0:1")]).toEqual(["::1", "::1"]);
    expect([canonicalizeHost("0:0:0:0:0:0:0:0"), canonicalizeHost("LOCALHOST")]).toEqual(["::", "localhost"]);
    for (const raw of ["evil.example@127.0.0.1", "127.0.0.1/x", "127.0.0.1:9", "0.0.0.0@localhost", "localhost."]) {
      expect([canonicalizeHost(raw), isLoopbackHost(raw)]).toEqual([raw, false]);
    }
    expect("localhost 127.0.0.1 127.0.1.1 ::1 [::1] 0:0:0:0:0:0:0:1".split(" ").every(isLoopbackHost)).toBe(true);
    const nonLoop = ["", ..."0.0.0.0 :: [::] 192.168.1.10 example.com ::ffff:127.0.0.1 [::ffff:127.0.0.1]".split(" ")];
    expect(nonLoop.every((h) => !isLoopbackHost(h))).toBe(true);
    expect("0.0.0.0 :: [::] 0:0:0:0:0:0:0:0".split(" ").every(isWildcardHost)).toBe(true);
    expect(isWildcardHost("127.0.0.1")).toBe(false);

    const fb = "http://localhost:7392";
    expect(dialableOrigin("127.0.0.1", 7392, fb)).toBe("http://127.0.0.1:7392");
    expect(dialableOrigin("0:0:0:0:0:0:0:1", 7392, fb)).toBe("http://[::1]:7392");
    expect(dialableOrigin("0.0.0.0", 7392, fb)).toBe("http://127.0.0.1:7392");
    expect(dialableOrigin("::", 7392, fb)).toBe("http://[::1]:7392");
    expect(dialableOrigin("", 7392, fb)).toBe(fb);
    expect(dialableOrigin("192.168.1.50", 7392, "http://192.168.1.50:7392")).toBe("http://192.168.1.50:7392");
  });

  it("enforces explicit loopback, localhost/IPv6, and wildcard origin policies", () => {
    const check = (host: string, ok: (string | undefined)[], bad: string[], ifaces?: () => string[]) => {
      const g = createServerOriginGate(host, ifaces);
      g.setPort(7392);
      expect(ok.every((o) => g.registry.isAllowed(o))).toBe(true);
      expect(bad.every((o) => !g.registry.isAllowed(o))).toBe(true);
      return g;
    };
    expect(createServerOriginGate("127.0.0.1").registry.isAllowed("http://127.0.0.1:7392")).toBe(false);
    const g4 = check(
      "127.0.0.1",
      [undefined, "http://127.0.0.1:7392"],
      ["http://127.0.0.1:3000", "http://localhost:7392", "http://[::1]:7392", "null", "", "https://127.0.0.1:7392"]
    );
    expect(
      g4.registry.registerFromUrl("http://localhost:7392/?devframe_viewer_origin=http://evil.example")
    ).toBeUndefined();
    const loOk = ["http://localhost:7392", "http://127.0.0.1:7392", "http://[::1]:7392"];
    const loBad = [
      "http://localhost:3000",
      "http://evil.example:7392",
      "http://localhost.:7392",
      "http://[::ffff:127.0.0.1]:7392"
    ];
    check("localhost", loOk, loBad);
    check("::1", ["http://[::1]:7392", "http://[0:0:0:0:0:0:0:1]:7392"], ["http://[::1]:3000"]);
    const wildOk = [...loOk, "http://192.168.1.50:7392", "http://[fd00::1234]:7392"];
    const wildBad = ["http://attacker.example:7392", "http://203.0.113.99:7392", "http://localhost:3000"];
    check("0.0.0.0", wildOk, wildBad, () => ["192.168.1.50", "fd00::1234%en0"]);
    check("0.0.0.0", ["http://localhost:7392"], ["http://192.168.1.50:7392"], () => {
      throw new Error("EACCES");
    });
  });
});

describe("secureDevframeDir", () => {
  it("hardens permissions without following symlinks and warns on unwritable or invalid paths", async () => {
    if (process.platform === "win32") {
      return;
    }
    const base = mkdtempSync(join(tmpdir(), "at-devframe-"));
    const mode = (p: string) => statSync(p).mode & 0o777;
    const mk = (name: string, m?: number) => {
      const p = join(base, name);
      mkdirSync(p, m ? { mode: m } : undefined);
      return p;
    };
    const run = async (home: string) => {
      const warn = vi.fn<(m: string) => void>();
      await secureDevframeDir(home, warn);
      return warn;
    };
    try {
      const home = mk("home");
      await secureDevframeDir(home);
      const auth = join(home, ".estela/devframe/auth.json");
      writeFileSync(auth, '{"secret":"test"}\n', { mode: 0o644 });
      await secureDevframeDir(home);
      expect([mode(join(home, ".estela/devframe")), mode(auth)]).toEqual([0o700, 0o600]);

      const victim = join(base, "victim.txt");
      writeFileSync(victim, "ok", { mode: 0o644 });
      const symAuth = mk("sym-auth");
      await secureDevframeDir(symAuth);
      symlinkSync(victim, join(symAuth, ".estela/devframe/auth.json"));
      await secureDevframeDir(symAuth);
      expect(mode(victim)).toBe(0o644);

      const fileHome = mk("file-home");
      writeFileSync(join(fileHome, ".estela"), "not a dir");
      expect(await run(fileHome)).toHaveBeenCalledTimes(1);

      const symHome = join(base, "sym-home");
      const symTarget = mk("sym-target", 0o755);
      mkdirSync(join(symHome, ".estela"), { recursive: true });
      symlinkSync(symTarget, join(symHome, ".estela/devframe"));
      expect(await run(symHome)).toHaveBeenCalledWith(expect.stringContaining("symbolic link"));
      expect(mode(symTarget)).toBe(0o755);

      const [linkedHome, linkedTarget, dangling] = [mk("linked-home"), mk("linked-target"), mk("dangling")];
      symlinkSync(linkedTarget, join(linkedHome, ".estela"));
      expect(await run(linkedHome)).not.toHaveBeenCalled();
      expect(mode(join(linkedTarget, "devframe"))).toBe(0o700);
      symlinkSync(join(base, "missing"), join(dangling, ".estela"));
      expect(await run(dangling)).toHaveBeenCalledWith(expect.stringContaining("symbolic link"));

      if (process.getuid?.() !== 0) {
        const ro = mk("ro-home", 0o500);
        try {
          expect(await run(ro)).toHaveBeenCalledTimes(1);
        } finally {
          chmodSync(ro, 0o700);
        }
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
