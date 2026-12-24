import { parse, printErrors } from "@bomb.sh/router";
import { describe, expect, it } from "vite-plus/test";
import { cliRoutes, helpText, versionText } from "./routes.ts";

const routes = cliRoutes("1.2.3");
const route = (...argv: string[]) => parse(routes, { argv });

/** The execute intent of `argv`; anything else fails the test with what the router returned. */
function execute(...argv: string[]) {
  const result = route(...argv);
  if (!result.ok || result.method !== "execute") {
    throw new Error(
      `no execute intent for ${JSON.stringify(argv)}: ${result.ok ? result.method : printErrors(result)}`
    );
  }
  return result;
}

/** The router's message for `argv`, which must be rejected. */
function rejection(...argv: string[]): string {
  const result = route(...argv);
  if (result.ok) {
    throw new Error(`${JSON.stringify(argv)} was accepted as ${result.method} ${result.route}`);
  }
  return printErrors(result);
}

const S = "/tmp/session.json";

describe("cli routes", () => {
  it("takes the session, every option, and every command with their models", () => {
    const cases: [string[], string, object][] = [
      [[S], "/", { session: S }],
      [["build", S, "--out-dir", "x"], "/build", { session: S, outDir: "x" }],
      [["build", "--out-dir=x"], "/build", { outDir: "x" }],
      [["export-atif", S, "--out", "x.json"], "/export-atif", { session: S, out: "x.json" }],
      [["export-otlp", "--out=y.json", S], "/export-otlp", { session: S, out: "y.json" }],
      [["--port", "7392", S], "/", { port: 7392, session: S }],
      [["--port", "0"], "/", { port: 0 }],
      [["mcp", S], "/mcp", { session: S }],
      [["mcp"], "/mcp", { index: undefined }],
      [["mcp", "--no-index", S], "/mcp", { session: S, index: false }],
      [["mcp", "--index"], "/mcp", { index: true }],
      // A separate content index toggle, on the dev server only.
      [["--no-content-index"], "/", { contentIndex: false, index: undefined }],
      [["--content-index", "--no-index"], "/", { contentIndex: true, index: false }],
      // Every dev server parameter stays undefined unless given; `app.ts` compares against that empty model.
      [[], "/", {}],
      [
        ["--pick", "--no-index", "--no-open", "--no-auth", "--mcp"],
        "/",
        { pick: true, index: false, open: false, auth: false, mcp: true }
      ],
      // A session path that looks like a number stays text.
      [["export-atif", "2026-11-10-session.jsonl"], "/export-atif", { session: "2026-11-10-session.jsonl" }],
      [["123"], "/", { session: "123" }],
      // A bare word that names a command selects it, so such a host is written with `=`; after the first one it is a value.
      [["--host=build"], "/", { host: "build" }],
      [["mcp", "build"], "/mcp", { session: "build" }],
      [["build", "--out-dir", "mcp"], "/build", { outDir: "mcp" }],
      [["--host=mcp", S], "/", { host: "mcp", session: S }]
    ];
    for (const [argv, path, model] of cases) {
      expect(execute(...argv)).toMatchObject({ route: path, model });
    }
    expect(Object.entries(execute().model).filter(([, value]) => value !== undefined)).toEqual([]);
    // The tokens after -- are the caller's literals.
    expect(execute("--", "--weird.json")).toMatchObject({
      model: { session: undefined },
      literals: [{ text: "--weird.json" }]
    });
  });

  it("rejects what the routes do not take, with the router reason", () => {
    const rejected: [string[], string][] = [
      [[S, "/tmp/b.json"], "unexpected: `/tmp/b.json`"],
      [["build", "x", "--out-dir"], "--out-dir requires a value"],
      [["--port", "--no-open"], "--port requires a value"],
      [["build", "--out-dir="], "outDir: expected a value"],
      // `-` would name a file to create; stdout is not a target.
      [["export-otlp", "--out", "-"], "out: expected a path; writing to stdout (-) is not supported"],
      [["build", "--out-dir=-"], "outDir: expected a path; writing to stdout (-) is not supported"],
      [["--bogus"], "unexpected: `--bogus`"],
      [["build", "--pretty"], "unexpected: `--pretty`"],
      [["mcp", "--pick"], "unexpected: `--pick`"],
      [["--port", "1", "--port", "2"], "unexpected: `--port`"],
      [["--open", "--no-open"], "unexpected: `--no-open`"],
      [["--open=false"], "unexpected: `--open=false`"],
      // `--index` follows the dev server's rules on `mcp` too: never with `=`, never twice.
      [["mcp", "--index=false"], "unexpected: `--index=false`"],
      [["mcp", "--index", "--no-index"], "unexpected: `--no-index`"],
      [["--host", "build"], "--host requires a value"],
      [["--port", "70000"], "port: expected a port number from 0 to 65535"],
      [["--port", "abc"], "port: expected a port number from 0 to 65535"]
    ];
    for (const [argv, message] of rejected) {
      expect(rejection(...argv), argv.join(" ")).toBe(message);
    }
    for (const argv of [
      ["--content-index", "--no-content-index"],
      ["mcp", "--no-content-index"],
      ["export-atif", "--out-dir", "x"]
    ]) {
      expect(rejection(...argv)).toContain("unexpected");
    }
  });

  it("answers --help and --version on every route", () => {
    for (const command of [[], ["build"], ["mcp"], ["export-atif"], ["export-otlp"]]) {
      const path = `/${command.join("/")}`;
      expect(route(...command, "--help")).toMatchObject({ ok: true, method: "help", route: path });
      expect(route(...command, "-h", "--port")).toMatchObject({ ok: true, method: "help", route: path });
      expect(route(...command, "-v")).toMatchObject({ ok: true, method: "version", route: path });
    }
    expect(versionText("1.2.3")).toBe("estela 1.2.3");
  });
});

describe("helpText", () => {
  function help(...argv: string[]): string {
    const result = route(...argv, "--help");
    if (!result.ok || result.method !== "help") {
      throw new Error(`no help intent for ${JSON.stringify(argv)}`);
    }
    return helpText(result);
  }

  it("lists every command and the dev server options, with the session before options or after a command", () => {
    const text = help();
    expect(text.split("\n")[0]).toBe("estela 1.2.3");
    expect(text).toContain("Usage:\n  estela [OPTIONS] [SESSION]\n  estela <COMMAND> [OPTIONS] [SESSION]\n");
    expect(text).not.toContain("<SESSION>");
    expect(
      [
        "build",
        "mcp",
        "export-atif",
        "export-otlp",
        "--pick",
        "--no-index",
        "--no-content-index",
        "--port <VALUE>"
      ].map((name) => text.includes(name))
    ).toEqual(Array(8).fill(true));
  });

  it("names a command with the program in front of it, and lists only that command's options", () => {
    const build = help("build");
    expect(build.split("\n")[0]).toBe("estela build 1.2.3");
    expect(build).toContain("Usage:\n  estela build [OPTIONS] [SESSION]\n");
    expect(build).toContain("[SESSION]  A session file, path#sessionId, or canonical Estela JSON");
    expect(build).toContain("--out-dir <VALUE>");
    expect(build).not.toContain("--pick");
    // `mcp` takes --no-index with it; the dev server's other options stay out.
    const mcp = help("mcp");
    expect([mcp.split("\n")[0], mcp.includes("--no-index"), mcp.includes("--pick")]).toEqual([
      "estela mcp 1.2.3",
      true,
      false
    ]);
  });
});
