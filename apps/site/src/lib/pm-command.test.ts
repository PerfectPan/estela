import { describe, expect, it } from "vite-plus/test";
import { rewritePmBlock, rewritePmCommand } from "./pm-command.ts";

describe("rewritePmCommand", () => {
  it("rewrites npx and global npm installs for every supported package manager", () => {
    expect(rewritePmCommand("npx @rivus/estela", "npm")).toBe("npx @rivus/estela");
    expect(rewritePmCommand("npx @rivus/estela", "pnpm")).toBe("pnpm dlx @rivus/estela");
    expect(rewritePmCommand("npx @rivus/estela", "yarn")).toBe("yarn dlx @rivus/estela");
    expect(rewritePmCommand("npx @rivus/estela", "bun")).toBe("bunx @rivus/estela");

    expect(rewritePmCommand("npx @rivus/estela build path/to/session.jsonl", "pnpm")).toBe(
      "pnpm dlx @rivus/estela build path/to/session.jsonl"
    );
    expect(rewritePmCommand("npm install -g @rivus/estela", "npm")).toBe("npm install -g @rivus/estela");
    expect(rewritePmCommand("npm install -g @rivus/estela", "pnpm")).toBe("pnpm add -g @rivus/estela");
    expect(rewritePmCommand("npm install -g @rivus/estela", "yarn")).toBe("yarn global add @rivus/estela");
    expect(rewritePmCommand("npm install -g @rivus/estela", "bun")).toBe("bun add -g @rivus/estela");
  });

  it("leaves non-npx and non-global-install commands unchanged", () => {
    expect(rewritePmCommand("dsh plugin --profile web add @rivus/dsh-estela", "bun")).toBe(
      "dsh plugin --profile web add @rivus/dsh-estela"
    );
    expect(rewritePmCommand("estela --pick", "yarn")).toBe("estela --pick");
    expect(rewritePmBlock("npm install -g @rivus/estela\nestela", "pnpm")).toBe("pnpm add -g @rivus/estela\nestela");
  });
});
