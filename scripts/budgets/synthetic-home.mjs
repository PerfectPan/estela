import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WORDS = "build cache delta error field graph index kernel model parse query token".split(" ");
const [NEWEST, SPREAD_MS] = [Date.UTC(2026, 9, 1), 30 * 24 * 3600 * 1000];
const CODEX_META = { originator: "codex_cli", cli_version: "0.1.0", source: "cli", model_provider: "openai" };
const CODEX_CTX = {
  approval_policy: "never",
  sandbox_policy: { type: "read-only" },
  model: "gpt-test",
  effort: "medium",
  summary: "auto"
};
const iso = (ms) => new Date(ms).toISOString();
const words = (n, s) =>
  Array.from({ length: Math.ceil(n) }, (_, i) => WORDS[(s * 31 + i * 7) % WORDS.length]).join(" ");
const hex = (p, i) => (i * 2654435761 + p.charCodeAt(0)).toString(16).padStart(12, "0").slice(-12);
const sid = (p, i) => `${p}000000-0000-4000-8000-${hex(p, i)}`;
const toJsonl = (lines) => lines.map((l) => `${JSON.stringify(l)}\n`).join("");
const codexUsage = (n) => ({
  input_tokens: n,
  cached_input_tokens: Math.floor(n * 0.8),
  output_tokens: 50,
  cache_write_input_tokens: 0,
  reasoning_output_tokens: 5,
  total_tokens: n + 50
});

function claudeSession(index, start, turns, outWords) {
  const [id, lines] = [sid("c", index), []];
  const base = { sessionId: id, cwd: `/work/project-${index % 40}`, version: "2.0.0" };
  let clock = start;
  const push = (obj) => lines.push({ timestamp: iso((clock += 1000)), ...base, ...obj });
  const user = (uuid, content) => push({ type: "user", uuid, message: { role: "user", content } });
  const asst = (tag, stop_reason, usage, content) =>
    push({
      type: "assistant",
      uuid: `a${tag}`,
      requestId: `req-${tag}`,
      message: { role: "assistant", model: "claude-test", id: `msg-${tag}`, stop_reason, usage, content }
    });
  for (let t = 1; t <= turns; t++) {
    const tool = `toolu-${t}`;
    const cache = { cache_read_input_tokens: 800 * t, cache_creation_input_tokens: 20 };
    const call = { type: "tool_use", id: tool, name: "Bash", input: { command: `npm test -- ${t}` } };
    user(`u${t}a`, `Task ${index}.${t}: ${words(12, index + t)}`);
    asst(`${t}a`, "tool_use", { input_tokens: 1000 * t, output_tokens: 40, ...cache }, [
      { type: "thinking", thinking: words(20, t) },
      call
    ]);
    user(`u${t}b`, [{ type: "tool_result", tool_use_id: tool, content: words(outWords, t) }]);
    asst(`${t}b`, "end_turn", { input_tokens: 1100 * t, output_tokens: 60 }, [{ type: "text", text: words(30, t) }]);
  }
  return { id, end: clock, text: toJsonl(lines) };
}

function codexSession(index, start, turns, outWords) {
  const [id, cwd, lines] = [sid("d", index), `/work/service-${index % 40}`, []];
  let clock = start;
  const put = (type, payload) => lines.push({ timestamp: iso((clock += 500)), type, payload });
  const msg = (role, type, text, extra) =>
    put("response_item", { type: "message", role, content: [{ type, text }], ...extra });
  put("session_meta", {
    id,
    session_id: id,
    timestamp: iso(start),
    cwd,
    ...CODEX_META,
    base_instructions: { text: "Be brief." }
  });
  for (let t = 1; t <= turns; t++) {
    const turnId = `turn-${t}`;
    put("turn_context", { turn_id: turnId, cwd, ...CODEX_CTX });
    put("event_msg", { type: "task_started", turn_id: turnId, started_at: t, model_context_window: 200000 });
    msg("user", "input_text", `Task ${index}.${t}: ${words(12, index + t)}`);
    put("response_item", {
      type: "function_call",
      name: "shell",
      arguments: '{"command":["npm","test"]}',
      call_id: `call-${t}`
    });
    const usage = { total_token_usage: codexUsage(1000 * t), last_token_usage: codexUsage(1000) };
    put("event_msg", { type: "token_count", info: { ...usage, model_context_window: 200000 }, rate_limits: null });
    put("response_item", {
      type: "function_call_output",
      call_id: `call-${t}`,
      output: `Exit code: 0\nOutput:\n${words(outWords, t)}`
    });
    msg("assistant", "output_text", words(30, t), { phase: "final" });
    put("event_msg", { type: "task_complete", turn_id: turnId, last_agent_message: "done", duration_ms: 3000 });
  }
  return { id, end: clock, text: toJsonl(lines) };
}

function writeStamped(dir, filename, session) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, filename);
  writeFileSync(path, session.text);
  utimesSync(path, session.end / 1000, session.end / 1000);
  return Buffer.byteLength(session.text);
}

export function writeSyntheticHome(home, perAgent) {
  let bytes = 0;
  const pad = (n) => String(n).padStart(2, "0");
  for (let i = 0; i < perAgent; i++) {
    const start = NEWEST - Math.floor((i / perAgent) * SPREAD_MS);
    const [turns, outWords] = [1 + (i % 12), (200 + (i % 9) * 900) / 6];
    const claude = claudeSession(i, start, turns, outWords);
    bytes += writeStamped(join(home, ".claude/projects", `-work-project-${i % 40}`), `${claude.id}.jsonl`, claude);
    const [codex, d] = [codexSession(i, start, turns, outWords), new Date(start)];
    const dir = join(
      home,
      ".codex/sessions",
      String(d.getUTCFullYear()),
      pad(d.getUTCMonth() + 1),
      pad(d.getUTCDate())
    );
    bytes += writeStamped(dir, `rollout-${iso(start).slice(0, 19).replaceAll(":", "-")}-${codex.id}.jsonl`, codex);
  }
  return { sessions: { "claude-code": perAgent, codex: perAgent }, bytes };
}
