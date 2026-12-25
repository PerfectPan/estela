import type { SessionCatalog } from "@rivus/estela-server";
import { homedir as homeDir } from "node:os";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { runDev, type DevInput } from "../src/entry/commands/dev.ts";
import { CliError, failureReport } from "../src/entry/failure.ts";

type Catalog = Pick<
  SessionCatalog,
  "indexUnavailable" | "start" | "listSessions" | "startedFromIndex" | "unreadableRoots" | "discovered"
>;
let server: { catalog: Catalog; close: () => void } | undefined;

vi.mock("../src/server.ts", () => ({
  createEstelaServer: () => {
    if (!server) {
      throw new Error("no server prepared");
    }
    return server;
  }
}));

afterEach(() => {
  vi.restoreAllMocks();
  server = undefined;
});

describe("runDev with --pick", () => {
  it("wraps a discover failure behind indexed rows as a redacted CliError and closes the server", async () => {
    let closed = false;
    server = {
      catalog: {
        indexUnavailable: undefined,
        startedFromIndex: true,
        unreadableRoots: [],
        start: async () => {},
        listSessions: async () => ({
          agents: [{ id: "fake", displayName: "Fake", count: 1 }],
          rows: [],
          complete: true,
          content: { status: "disabled" },
          pending: 0,
          revision: 1,
          pricesVersion: "test"
        }),
        discovered: async () => {
          throw Object.assign(new Error(`EACCES: stat '${homeDir()}/sessions/s.jsonl'`), { code: "EACCES" });
        }
      },
      close: () => void (closed = true)
    };
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((c) => (out.push(String(c)), true));
    vi.spyOn(process.stderr, "write").mockImplementation((c) => (out.push(String(c)), true));

    const input: DevInput = {
      initial: { kind: "pick" },
      port: undefined,
      host: "localhost",
      open: false,
      auth: true,
      mcp: { enabled: false },
      index: { enabled: true, contentIndex: true },
      redacts: true
    };
    const thrown: unknown = await runDev(input, "0.0.0").catch((err) => err);
    expect(thrown).toBeInstanceOf(CliError);
    expect(failureReport((thrown as CliError).failure)).toEqual({
      kind: "message",
      exitCode: 1,
      cause: "Could not index sessions: EACCES: stat '~/sessions/s.jsonl'",
      fix: "Check the agent session directories, or pass --no-index."
    });
    const text = out.join("");
    expect([closed, text.includes("1 sessions from the index")]).toEqual([true, true]);
    expect([text.includes(homeDir()), text.includes("\n    at ")]).toEqual([false, false]);
  });
});
