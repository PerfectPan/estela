import { Writable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { startSessionIndex } from "./index-progress.ts";
import { installPlainFilter, sayMcpRoute, sayReady } from "./terminal.ts";

const stdout = process.stdout as NodeJS.WriteStream & { columns: number | undefined };
const orig = { isTTY: stdout.isTTY, columns: stdout.columns, write: stdout.write.bind(stdout) };

afterEach(() => {
  vi.unstubAllEnvs();
  Object.assign(stdout, orig);
});

function capture(isTTY = true, columns?: number): string[] {
  const chunks: string[] = [];
  stdout.isTTY = isTTY;
  if (columns !== undefined) {
    stdout.columns = columns;
  }
  vi.stubEnv("NO_COLOR", "");
  delete process.env.NO_COLOR;
  stdout.write = (chunk: string | Uint8Array) => (chunks.push(String(chunk)), true);
  return chunks;
}

describe("terminal output helpers", () => {
  it("sayReady, sayMcpRoute, and startSessionIndex format TTY boxes, tokens, and non-TTY summaries", () => {
    const url = "http://localhost:7392/__estela/";
    for (const columns of [0, 8]) {
      const c = capture(true, columns);
      sayReady(url);
      expect(c.join("")).toContain(`Ready: ${url}`);
    }

    vi.stubEnv("TERM", "xterm-256color");
    const osc = capture(true, 120);
    sayReady(url);
    const raw = osc.join("");
    const lines = stripVTControlCharacters(raw).split("\n");
    const start = lines.findIndex((l) => l.includes("┌"));
    const box = lines.slice(start, lines.findIndex((l, i) => i > start && l.includes("└─")) + 1);
    expect(raw.split(`\u001b]8;;${url}\u001b\\`)).toHaveLength(2);
    expect([box.length, new Set(box.map((l) => l.length)).size, box[1]?.includes(url)]).toEqual([3, 1, true]);
    expect(lines.join("\n").split(url)).toHaveLength(2);

    vi.stubEnv("TERM", "dumb");
    const dumb = capture(true, 120);
    sayReady(url);
    expect(dumb.join("")).not.toContain("\u001b]8;;");
    expect(stripVTControlCharacters(dumb.join("")).split(url)).toHaveLength(2);

    const mcpUrl = `${url}__mcp`;
    const c1 = capture(true, 120);
    vi.stubEnv("NO_COLOR", "1");
    sayMcpRoute(mcpUrl, "made-token");
    expect(c1.join("")).toBe(`MCP: ${mcpUrl}\nMCP header: Authorization: Bearer made-token\n`);
    const c2 = capture(true, 120);
    sayMcpRoute(mcpUrl, undefined);
    expect(stripVTControlCharacters(c2.join(""))).toContain("MCP header: Authorization: Bearer $ESTELA_MCP_TOKEN");

    const s = capture(false);
    const idx = startSessionIndex();
    idx.tick([{ name: "Claude Code", read: 1, done: false }]);
    expect(s).toEqual([]);
    idx.tick([
      { name: "Claude Code", read: 2, done: true },
      { name: "Codex", read: 0, done: true, checked: "~/.codex/a", unreadable: "~/.codex/s" },
      { name: "Grok", read: 1, total: 1, done: true, unreadable: "~/.grok/old" },
      { name: "Pi", read: 2, done: true, unreadable: "~/.pi/s" }
    ]);
    idx.finish();
    expect(s.join("")).toBe(
      "Claude Code: 2/2 files read\nCodex: 0 files, checked ~/.codex/a, could not read ~/.codex/s\nGrok: 1/1 files read, could not read ~/.grok/old\nPi: 2 files read, could not read ~/.pi/s\n"
    );
  });
});

describe("installPlainFilter", () => {
  it("passes plain/binary buffers through, strips ESC, invokes write callbacks, and sanitizes devframe/auth banners", async () => {
    const [binary, plain] = [Buffer.from([0x00, 0x80, 0xfe, 0xff]), Buffer.from("hello")];
    const cases: [string | Uint8Array, string | Uint8Array][] = [
      ["\u001b[31mred\u001b[0m", "red"],
      [Buffer.from("\u001b[31mred\u001b[0m"), "red"],
      [plain, plain],
      [binary, binary]
    ];
    for (const [chunk, expected] of cases) {
      for (const enc of ["none", null, undefined, "utf8"] as const) {
        const written: (string | Uint8Array)[] = [];
        const stream = new Writable({
          decodeStrings: false,
          write: (c: string | Uint8Array, _, d) => (written.push(c), d())
        });
        stdout.isTTY = false;
        stdout.write = stream.write.bind(stream);
        installPlainFilter();
        const cb = vi.fn<(err?: Error | null) => void>();
        if (enc === "none") {
          stdout.write(chunk, cb);
        } else {
          Reflect.apply(stdout.write.bind(stdout), undefined, [chunk, enc, cb]);
        }
        await new Promise((resolve) => setImmediate(resolve));
        expect(cb).toHaveBeenCalledOnce();
        expect(written).toEqual([expected]);
      }
    }

    const home = `${"/Users"}/alice`;
    const line = `\u001b[36m[devframe] copying SPA from ${home}/app/web/dist -> /tmp/out\u001b[39m\n`;
    const tty = capture(true);
    installPlainFilter({ homeDir: home });
    stdout.write(line);
    stdout.write(`other ${home}\n`);
    stdout.write(
      `\u001b[36m[devframe]\u001b[39m \u001b]8;;https://evil\u0007click\u001b]8;;\u0007 \u001b[2K\u001bPbad\u001b\\\u001b_apc\u001b\\\u009b31m\u202E${home}/x\r\n`
    );
    stdout.write(
      Buffer.from(
        "\n\u001b[33mauth code\u001b[0m  123456\nua  \u001b]52;c;bad\u0007\u001b^pm\u001b\\\u001bXsos\u001b\\\u202Eevil\r\nexpires at 10:00\n"
      )
    );
    expect(tty).toEqual([
      "\u001b[36m[devframe] copying SPA from ~/app/web/dist -> /tmp/out\u001b[39m\n",
      `other ${home}\n`,
      "\u001b[36m[devframe]\u001b[39m click ~/x\n",
      "\n\u001b[33mauth code\u001b[0m  123456\nua  evil\nexpires at 10:00\n"
    ]);

    const nonTty = capture(false);
    installPlainFilter({ homeDir: home });
    stdout.write(Buffer.from(line));
    expect(nonTty).toEqual(["[devframe] copying SPA from ~/app/web/dist -> /tmp/out\n"]);
  });
});
