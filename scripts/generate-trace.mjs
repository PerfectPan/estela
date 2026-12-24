#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

const str = (d) => ({ type: "string", default: d });
const opts = {
  events: str("10000"),
  out: str(join(tmpdir(), "estela-generated")),
  name: str("generated.trace.json"),
  seed: str("7"),
  help: { type: "boolean", short: "h", default: false }
};
const { values } = parseArgs({ options: opts });
if (values.help) {
  process.stdout.write("Usage: node scripts/generate-trace.mjs [--events n] [--out dir] [--name file] [--seed n]\n");
  process.exit(0);
}
const target = Number(values.events);
if (!Number.isInteger(target) || target < 50) {
  process.stderr.write("--events must be an integer of at least 50\n");
  process.exit(1);
}

let state = Number(values.seed) >>> 0;
const random = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), state | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const between = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));

const PROMPTS = [
  "Why does the refresh test fail only in CI?",
  "Pin the clock in the test and rerun the suite",
  "Find every caller of refreshToken() and list them",
  "Check the CI config for timezone differences",
  "Make the retry backoff configurable",
  "Add a regression test for the expired token path",
  "Push it and open a PR",
  "Summarize what changed in this branch"
];
const FILES = "src/auth/refresh.ts src/auth/refresh.test.ts src/auth/token-store.ts src/http/client.ts".split(" ");
const COMMANDS = ["pnpm vitest run src/auth", "pnpm tsc --noEmit", "git status --short", 'rg -n "refreshToken" src'];
const THOUGHTS = ["Fake timer runs after module import…", "CI sets TZ=UTC so expiry crosses midnight…"];
const REPLIES = [
  "Installed fake timers before importing the module.",
  "All callers now await refresh before retrying."
];
const SUBAGENTS = [
  { id: "agent-callers", title: "Explore · callers", prompt: "Find every caller of refreshToken()" },
  { id: "agent-ci", title: "Explore · CI config", prompt: "Read the CI workflow and report timezone settings" }
];

const [events, agents] = [[], [{ id: "main" }]];
let [line, requestSeq, callSeq, context, failures, turn] = [0, 0, 0, 8_000, 0, 0];
let clock = Date.parse(process.env.GENERATED_TRACE_START ?? "") || Date.now() - 3 * 3600_000;
const startedAt = clock;
const tick = (lo, hi) => (clock += between(lo, hi));

function push(kind, payload, extra) {
  const id = `g${++line}`;
  const source = { file: "generated.jsonl", offset: line * 100, length: 100, line };
  const original = { type: kind, uuid: id, timestamp: new Date(clock).toISOString() };
  const event = { id, seq: events.length, ts: clock, kind, ...extra, payload, source, original };
  events.push(event);
  return event;
}

function longOutput(seed) {
  let out = "";
  for (let i = 0; out.length < 6_000; i++) {
    out += `${i ? "\n" : ""}  ✓ src/auth/case-${seed}-${i}.test.ts > refresh > keeps session (${between(2, 40)} ms)`;
  }
  return out;
}

function request(agentId, grow = true) {
  const requestId = `req-${++requestSeq}`;
  context += grow ? between(500, 1_100) : 0;
  const usage = { inputTokens: agentId ? between(6_000, 14_000) : context, outputTokens: between(120, 1_600) };
  const p = { model: "claude-sonnet-5", usage, durationMs: between(1_500, 9_000), finishReason: "tool_use" };
  push("request", p, agentId ? { agentId, requestId } : { requestId });
  return requestId;
}

function tool(agentId, requestId, fail, long) {
  const [callId, bash] = [`call-${++callSeq}`, random() < 0.4];
  const name = bash ? "Bash" : pick(["Read", "Edit", "Grep"]);
  const fp = pick(FILES);
  const args = bash
    ? { command: pick(COMMANDS) }
    : name === "Grep"
      ? { pattern: "refreshToken", path: "src" }
      : { file_path: fp };
  push("tool_call", { callId, name, args }, agentId ? { agentId, requestId } : { requestId });
  tick(300, bash ? 12_000 : 1_500);
  const failOut = "FAIL src/auth/refresh.test.ts > refresh\nAssertionError: expected 2 to be 1";
  const readOut = `// ${args.file_path ?? "src"}\nexport function refreshToken() {}`;
  const output = long ? longOutput(callSeq) : bash ? (fail ? failOut : "ok") : readOut;
  const status = fail ? { isError: true, exitCode: 1 } : bash ? { exitCode: 0 } : {};
  push("tool_result", { callId, output, ...status }, agentId ? { agentId } : undefined);
}

function subagent(spec) {
  const callId = `call-${++callSeq}`;
  const args = { description: spec.prompt, subagent_type: "Explore" };
  const spawn = push("tool_call", { callId, name: "Task", args }, { requestId: `req-${requestSeq}` });
  agents.push({ id: spec.id, parentId: "main", spawnEventId: spawn.id, title: spec.title });
  for (let i = 0, rounds = between(6, 10); i < rounds; i++) {
    tick(4_000, 30_000);
    tool(spec.id, request(spec.id, false), i === rounds - 2 && spec.id === SUBAGENTS[1].id, false);
  }
  tick(2_000, 6_000);
  push("assistant", { text: `Done: ${spec.prompt.toLowerCase()}.` }, { agentId: spec.id });
  push("tool_result", { callId, output: `The ${spec.title} agent finished.` });
}

const compactAt = Math.round((target / 4) * 0.55);
let compacted = false;
while (events.length < target) {
  turn += 1;
  tick(20_000, 90_000);
  push("user", { text: PROMPTS[(turn - 1) % PROMPTS.length] });
  const turnStart = clock;
  for (let i = 0, rounds = between(12, 26); i < rounds && events.length < target; i++) {
    tick(3_000, 12_000);
    const requestId = request(undefined);
    if (random() < 0.3) {
      push("reasoning", { text: pick(THOUGHTS) }, { requestId });
    }
    const fail = failures < Math.max(3, Math.round(target / 900)) && random() < 0.05;
    failures += fail ? 1 : 0;
    tool(undefined, requestId, fail, requestSeq % 40 === 7);
    if (random() < 0.15) {
      for (let h = 0, n = between(2, 6); h < n; h++) {
        push("hook", { type: "hook_success", name: h % 2 ? "PostToolUse" : "PreToolUse", event: "hook_success" });
        tick(20, 200);
      }
    }
    const sub = turn === 3 && i === 4 ? SUBAGENTS[0] : turn === 5 && i === 3 ? SUBAGENTS[1] : undefined;
    if (sub && !agents.some((a) => a.id === sub.id)) {
      subagent(sub);
    }
    if ((!compacted && requestSeq >= compactAt) || context > 160_000) {
      compacted = true;
      tick(2_000, 4_000);
      const b = push("compaction", { trigger: "auto", preTokens: context, postTokens: (context = 22_100) });
      b.payload.summaryEventId = push("user", { text: "Summary: refresh test flakes.", compactSummary: true }).id;
      events.forEach((e) => {
        if (e.seq < b.seq && e.agentId === undefined && e.kind !== "compaction" && !e.shadowedBy) {
          e.shadowedBy = b.id;
        }
      });
    }
  }
  tick(2_000, 8_000);
  push("assistant", { text: pick(REPLIES) });
  push("system", { type: "turn_duration", durationMs: clock - turnStart });
}

const dir = resolve(values.out);
mkdirSync(dir, { recursive: true });
const path = join(dir, values.name);
const session = {
  id: `generated-${values.seed}`,
  title: "Fix flaky auth refresh test",
  cwd: "/work/checkout-service",
  startedAt,
  endedAt: clock
};
const capabilities = "requests usage durations reasoning compaction compactionTokens subagents hooks".split(" ");
writeFileSync(
  path,
  `${JSON.stringify({ schema: "estela", agent: "claude-code", session, capabilities, agents, events, skipped: [] })}\n`
);
process.stdout.write(`${path}\n${events.length} events, ${requestSeq} requests, ${turn} turns\n`);
