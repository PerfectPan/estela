import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { homedir as homeDir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createNodePlatform } from "@rivus/agent-kit/node";
import type { Trace } from "@rivus/estela-kernel";
import { homeRedaction, loadSession } from "@rivus/estela-server";
import { describe, expect, it } from "vite-plus/test";
import { ExportPathError, defaultExportPath, exportOf, writeExport, type ExportFormat } from "./write-export.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixture = (agent: string, rel: string) => join(repo, "fixtures/sessions", agent, "conformance", rel);
const platform = createNodePlatform();
const FIXTURES: Record<string, string> = {
  "claude-code":
    "plain/session.jsonl compaction/session.jsonl subagent/session.jsonl unknown-type/session.jsonl regroup/session.jsonl prompt-snapshot/session.jsonl",
  codex:
    "rollout-plain.jsonl rollout-token-count.jsonl rollout-compaction.jsonl rollout-subagent.jsonl rollout-unknown.jsonl",
  grok: "plain/updates.jsonl compaction/updates.jsonl subagent/updates.jsonl !unknown-type/updates.jsonl",
  pi: "plain/session.jsonl compaction/session.jsonl !unknown-type/session.jsonl",
  dsh: "plain/session.v4.jsonl compaction/session.v4.jsonl !unknown-type/session.v4.jsonl",
  opencode: "opencode.db#ses_smoke",
  "gemini-cli":
    "plain/chats/session-1.jsonl compaction/chats/session-1.jsonl message-update/chats/session-1.jsonl !unknown-type/chats/session-1.jsonl"
};
const oneShot = (t: Trace, f: ExportFormat) =>
  `${JSON.stringify(homeRedaction(homeDir()).value(exportOf(t, f)), null, 2)}\n`;

function checkAtif(traj: Record<string, unknown>, embedded: boolean): void {
  expect(traj.schema_version).toBe("ATIF-v1.8");
  const agent = traj.agent as Record<string, unknown>;
  const steps = traj.steps as Record<string, unknown>[];
  expect([typeof agent.name, typeof agent.version, steps.length > 0]).toEqual(["string", "string", true]);
  for (const [i, step] of steps.entries()) {
    expect([step.step_id, ["system", "user", "agent"].includes(String(step.source))]).toEqual([i + 1, true]);
    if (step.source !== "agent") {
      expect(["model_name", "reasoning_content", "tool_calls", "metrics"].every((f) => step[f] === undefined)).toBe(
        true
      );
    }
    const calls = (step.tool_calls ?? []) as { tool_call_id: string; arguments: unknown }[];
    const ok = (c: { tool_call_id: string; arguments: unknown }) =>
      !!c.arguments &&
      typeof c.arguments === "object" &&
      !Array.isArray(c.arguments) &&
      typeof c.tool_call_id === "string";
    expect(calls.every(ok)).toBe(true);
    const callIds = new Set(calls.map((c) => c.tool_call_id));
    const results = (step.observation as { results?: { source_call_id?: string }[] } | undefined)?.results ?? [];
    expect(results.every((r) => r.source_call_id === undefined || callIds.has(r.source_call_id))).toBe(true);
    if (step.timestamp !== undefined) {
      expect(step.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    }
  }
  if (embedded) {
    expect(typeof traj.trajectory_id).toBe("string");
  }
  const subs = (traj.subagent_trajectories ?? []) as Record<string, unknown>[];
  subs.forEach((sub) => checkAtif(sub, true));
  expect(new Set(subs.map((s) => s.trajectory_id)).size).toBe(subs.length);
}

describe("export", () => {
  it("writes redacted/unredacted exports, validates OTLP, avoids/refuses symlinks, and overwrites regular files", async () => {
    const trace = await loadSession(
      { agent: "claude-code", path: fixture("claude-code", "plain/session.jsonl") },
      { platform }
    );
    const otlp = exportOf(trace, "otlp") as {
      resourceSpans: { resource: { attributes: unknown[] }; scopeSpans: { spans: Record<string, unknown>[] }[] }[];
    };
    expect(otlp.resourceSpans).toHaveLength(1);
    expect(otlp.resourceSpans[0]!.resource.attributes).toEqual([
      { key: "service.name", value: { stringValue: "estela" } }
    ]);
    for (const span of otlp.resourceSpans[0]!.scopeSpans[0]!.spans) {
      expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(span.spanId).toMatch(/^[0-9a-f]{16}$/);
      expect([typeof span.startTimeUnixNano, typeof span.kind]).toEqual(["string", "number"]);
    }
    const dir = mkdtempSync(join(tmpdir(), "at-export-"));
    const p = (n: string) => join(dir, n);
    const prevCwd = process.cwd();
    try {
      process.chdir(dir);
      expect(await writeExport(trace, "atif", p("redacted.json"), true)).toBeTruthy();
      expect(readFileSync(p("redacted.json"), "utf8")).not.toMatch(/sk-[A-Za-z0-9_]{10,}/);
      expect(await writeExport(trace, "atif", p("open.json"), false)).toBeTruthy();
      writeFileSync(p("victim.txt"), "untouched", "utf8");
      symlinkSync(p("victim.txt"), p("out-link.json"));
      for (const format of ["atif", "otlp"] as const) {
        const base = defaultExportPath(trace.session.id, format);
        const second = base.replace(/\.(atif|otlp)\.json$/, "-2.$1.json");
        const third = base.replace(/\.(atif|otlp)\.json$/, "-3.$1.json");
        symlinkSync(p("victim.txt"), base);
        symlinkSync(p("missing.txt"), second);
        expect(await writeExport(trace, format, undefined, true)).toBe(third);
        expect([(await lstat(base)).isSymbolicLink(), (await lstat(second)).isSymbolicLink()]).toEqual([true, true]);
        expect(readFileSync(p("victim.txt"), "utf8")).toBe("untouched");
        expect(readFileSync(third, "utf8")).toBe(oneShot(trace, format));
        await expect(writeExport(trace, format, p("out-link.json"), true)).rejects.toBeInstanceOf(ExportPathError);
        expect(readFileSync(p("victim.txt"), "utf8")).toBe("untouched");
        writeFileSync(p("regular.json"), "old", "utf8");
        await writeExport(trace, format, p("regular.json"), true);
        expect(readFileSync(p("regular.json"), "utf8")).toBe(oneShot(trace, format));
      }
    } finally {
      process.chdir(prevCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exports every conformance fixture and demo trace to structurally valid ATIF v1.8", async () => {
    for (const [agent, list] of Object.entries(FIXTURES)) {
      for (const spec of list.split(" ")) {
        const ok = !spec.startsWith("!");
        const [rel, sessionId] = (ok ? spec : spec.slice(1)).split("#");
        const trace = await loadSession(
          { agent, path: fixture(agent, rel!), ...(sessionId ? { sessionId } : {}) },
          { platform }
        );
        if (!ok) {
          expect(() => exportOf(trace, "atif")).toThrow("No events an ATIF step can come from");
        } else {
          checkAtif(exportOf(trace, "atif") as Record<string, unknown>, false);
        }
      }
    }
    const demo = JSON.parse(await readFile(join(repo, "fixtures/demo.trace.json"), "utf8")) as Trace;
    const steps = (exportOf(demo, "atif") as { steps: { extra?: { context_management?: Record<string, unknown> } }[] })
      .steps;
    expect(steps.find((s) => s.extra?.context_management)?.extra?.context_management).toEqual({
      type: "compaction",
      boundary: "replace"
    });
  });
});
