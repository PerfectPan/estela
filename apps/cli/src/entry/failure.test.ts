import { homedir as homeDir } from "node:os";
import { describe, expect, it } from "vite-plus/test";
import { failureReport, isListenFailure } from "./failure.ts";

describe("failureReport and isListenFailure", () => {
  it("sanitizes control/bidi chars, redacts index home paths, and maps usage/output/session/listen errors", () => {
    const sess = failureReport({
      kind: "session",
      action: "load",
      label: "/tmp/\u001b]8;;https://evil.example\u0007click\u001b]8;;\u0007/\u202Egpj.exe",
      cause: new Error("\u001b[31mbad\u001b[0m\nline\u202E\u0000detail")
    });
    expect(sess).toMatchObject({
      kind: "message",
      exitCode: 1,
      cause: "Could not load /tmp/click/gpj.exe: bad line detail"
    });
    expect(failureReport({ kind: "usage", detail: "line1\n\u001b[31mline2\u001b[0m\u202E" })).toMatchObject({
      kind: "message",
      cause: "line1\nline2"
    });
    expect(
      failureReport({ kind: "output", action: "build", cause: new Error("Not empty: /tmp/\u001b[31mdir\u001b[0m") })
    ).toMatchObject({
      kind: "message",
      exitCode: 1,
      cause: "Could not write build output: Not empty: /tmp/dir"
    });
    expect(failureReport({ kind: "output", action: "export", cause: new Error("Refusing symlink") })).toMatchObject({
      kind: "message",
      exitCode: 1,
      fix: expect.stringContaining("--out")
    });

    const gen = failureReport({
      kind: "session",
      action: "load",
      label: "/tmp/s.jsonl",
      cause: new Error("claude-code: /tmp/s.jsonl:1: unknown format generation")
    });
    expect(gen).toMatchObject({
      kind: "message",
      exitCode: 1,
      cause: "Could not load /tmp/s.jsonl: claude-code: /tmp/s.jsonl:1: unknown format generation",
      fix: expect.stringContaining("https://github.com/PerfectPan/estela/issues/new/choose")
    });
    expect(gen.kind === "message" ? gen.fix : "").toContain("npx @rivus/estela@latest");

    const idx = failureReport({
      kind: "index",
      cause: Object.assign(new Error(`EIO: stat '${homeDir()}/.codex/sessions/r.jsonl'`), { code: "EIO" })
    });
    expect(idx).toMatchObject({
      kind: "message",
      exitCode: 1,
      cause: "Could not index sessions: EIO: stat '~/.codex/sessions/r.jsonl'"
    });
    expect(idx.kind === "message" ? idx.cause : "").not.toContain(homeDir());

    const inUse = Object.assign(new Error("DF0052"), {
      code: "DF0052",
      cause: Object.assign(new Error("listen EADDRINUSE: 127.0.0.1:7392"), { code: "EADDRINUSE", syscall: "listen" })
    });
    const notAvail = Object.assign(new Error("listen EADDRNOTAVAIL"), { code: "EADDRNOTAVAIL", syscall: "listen" });
    expect([
      isListenFailure(inUse),
      isListenFailure(notAvail),
      isListenFailure(new Error("x")),
      isListenFailure(null)
    ]).toEqual([true, true, false, false]);
    expect(failureReport({ kind: "listen", host: "127.0.0.1", port: 7392, cause: inUse })).toEqual({
      kind: "message",
      exitCode: 1,
      cause: "Port 7392 is already in use.",
      fix: "Stop the process using port 7392, or pass --port with a free port (or omit --port)."
    });
    expect(failureReport({ kind: "listen", host: "203.0.113.1", port: 7392, cause: notAvail })).toMatchObject({
      kind: "message",
      exitCode: 1,
      cause: expect.stringContaining("Cannot listen on host 203.0.113.1")
    });
  });
});
