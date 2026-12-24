import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export type FixtureHome = Awaited<ReturnType<typeof buildFixtureHome>>;

const CLAUDE = ["plain", "compaction", "subagent"];
const CODEX = ["plain", "compaction", "token-count"];
const GROK = ["plain", "compaction"];
const READ_INPUT = { type: "object", properties: { file_path: { type: "string" } } };
const READ_TOOL = {
  name: "Read",
  description: "Read a file",
  schema: { name: "Read", description: "Read a file", input_schema: READ_INPUT }
};
const copy = (from: string, to: string) => cp(from, to, { recursive: true });

export const claudeRecord = (record: Record<string, unknown>, base?: Record<string, unknown>): string =>
  `${JSON.stringify({ sessionId: "s-rising", version: "2.0.0", ...base, ...record })}\n`;

export const claudeUser = (uuid: string, content: unknown, extra?: Record<string, unknown>): string =>
  claudeRecord({ type: "user", uuid, message: { role: "user", content }, ...extra });

type AsstOpts = {
  id?: string;
  model?: string;
  requestId?: string;
  stop?: string;
  usage?: Record<string, number>;
  extra?: Record<string, unknown>;
};

export const claudeAssistant = (uuid: string, content: unknown, opts: AsstOpts = {}): string => {
  const { id = `msg-${uuid}`, model = "claude-test", requestId, stop = "end_turn", usage, extra } = opts;
  const message = { role: "assistant", model, id, stop_reason: stop, ...(usage ? { usage } : {}), content };
  return claudeRecord({ type: "assistant", uuid, ...(requestId ? { requestId } : {}), ...extra, message });
};

export function claudeCompaction(
  [boundary, summary, head, tail]: [string, string, string, string],
  [preTokens, postTokens]: [number, number],
  summaryText: string,
  [ts0, ts1]: [string, string],
  base?: Record<string, unknown>
): string {
  const preservedSegment = { headUuid: head, anchorUuid: head, tailUuid: tail };
  const compactMetadata = { trigger: "auto", preTokens, postTokens, durationMs: 50, preservedSegment };
  const b = claudeRecord(
    { type: "system", subtype: "compact_boundary", uuid: boundary, timestamp: ts0, compactMetadata },
    base
  );
  const s = { ...base, parentUuid: boundary, timestamp: ts1, isCompactSummary: true, isVisibleInTranscriptOnly: true };
  return b + claudeUser(summary, summaryText, s);
}

const RISING: [number, string, number][] = [
  [1, "Start the task", 1000],
  [2, "Keep going", 2000],
  [3, "Keep this one", 3000],
  [4, "After the compaction", 600],
  [5, "One more", 900]
];

function risingSession(cwd: string, prompts: string[] = [], snapshots = false): string {
  let clock = 0;
  const at = () => new Date(Date.UTC(2026, 0, 1) + 1000 * clock++).toISOString();
  const out: string[] = [];
  for (const [n, text, input_tokens] of RISING) {
    if (snapshots && n <= 2) {
      const tools = n === 2 ? { tools: [READ_TOOL], cliPrefix: "Test CLI prefix." } : {};
      const attachment = { type: "prompt_snapshot", systemPrompt: ["You are a test agent."], ...tools };
      out.push(claudeRecord({ type: "attachment", uuid: `r-s${n}`, timestamp: at(), attachment }));
    }
    if (n === 4) {
      const comp = claudeCompaction(
        ["r-b1", "r-sum", "r-u3", "r-a3"],
        [3500, 400],
        "Summary of the earlier conversation.",
        [at(), at()],
        { cwd }
      );
      out.push(comp);
    }
    out.push(claudeUser(`r-u${n}`, text, { timestamp: at(), cwd }));
    const opts = {
      requestId: `req-r${n}`,
      usage: { input_tokens, output_tokens: 10 },
      extra: { timestamp: at(), cwd }
    };
    out.push(claudeAssistant(`r-a${n}`, [{ type: "text", text: `Reply ${n}` }], opts));
  }
  for (const [i, text] of prompts.entries()) {
    out.push(claudeUser(`r-x${i}`, text, { timestamp: at(), cwd }));
  }
  return out.join("");
}

async function writeSession(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

export async function buildFixtureHome(home: string, repo: string, opts: { codex?: boolean; browser?: boolean } = {}) {
  const fixtures = (agent: string) => join(repo, "fixtures/sessions", agent, "conformance");
  const projects = join(home, ".claude/projects");
  const claude = opts.browser ? [...CLAUDE, "unknown-type"] : CLAUDE;
  for (const name of claude) {
    await copy(join(fixtures("claude-code"), name), join(projects, `app-${name}`));
  }
  const [claudeRising, claudeSnapshot] = [
    join(projects, "app-rising/session.jsonl"),
    join(projects, "app-snapshot/session.jsonl")
  ];
  const homeCwd = `${home}/work/app`;
  const claudeHomeCwd = join(projects, homeCwd.replaceAll(/[^A-Za-z0-9]/g, "-"), "session.jsonl");
  if (opts.browser) {
    await copy(
      join(repo, "fixtures/sessions/claude-code/unknown-generation"),
      join(projects, "app-unknown-generation")
    );
    await writeSession(claudeRising, risingSession("/work/app"));
    await writeSession(claudeSnapshot, risingSession("/work/app", [], true));
    const forms = [
      `diff --git a${homeCwd}/src/a.ts b${homeCwd}/src/a.ts`,
      `Read ${homeCwd.slice(1)}/notes.md, relative to /`,
      `{"cwd":"${homeCwd.replaceAll("/", "\\/")}"}`,
      `open ${homeCwd.replaceAll("/", "%2F")} and ${homeCwd.toUpperCase()}`
    ];
    await writeSession(claudeHomeCwd, risingSession(homeCwd, forms));
  }
  if (opts.codex !== false) {
    const codex = join(home, ".codex/sessions/2026/01/01");
    await mkdir(codex, { recursive: true });
    for (const name of CODEX) {
      await cp(join(fixtures("codex"), `rollout-${name}.jsonl`), join(codex, `rollout-${name}.jsonl`));
    }
  }
  for (const name of GROK) {
    await copy(join(fixtures("grok"), name), join(home, ".grok/sessions/work-app", name));
  }
  const claudeCount = claude.length + (opts.browser ? 4 : 0);
  const counts: Record<"claude-code" | "codex" | "grok", number> = {
    "claude-code": claudeCount,
    codex: opts.codex === false ? 0 : CODEX.length,
    grok: GROK.length
  };
  const claudePlain = join(projects, "app-plain/session.jsonl");
  return { home, claudePlain, claudeRising, claudeHomeCwd, claudeSnapshot, counts };
}
