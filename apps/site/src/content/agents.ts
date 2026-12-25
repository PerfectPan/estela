// Mirrors the README's "Supported agents" table and docs/guide/supported-agents.md overrides.
// id | name | paths (comma-separated) | env overrides (comma-separated)
const SPEC = `
agy         | Antigravity CLI    | ~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/transcript_full.jsonl | ANTIGRAVITY_GEMINI_DIR
auggie      | Auggie CLI         | ~/.augment/sessions-v2/<project>/<session-id>.jsonl                                            | AUGGIE_CODING_AGENT_DIR, AUGMENT_CACHE_DIR
claude-code | Claude Code        | ~/.claude/projects/                                                                            | CLAUDE_CONFIG_DIR
cline       | Cline CLI          | ~/.cline/data/sessions/<session-id>/<session-id>.messages.json                                 | CLINE_SESSION_DATA_DIR, CLINE_DATA_DIR, CLINE_DIR
codex       | Codex              | ~/.codex/sessions/**/rollout-*.jsonl, ~/.codex/archived_sessions/**/rollout-*.jsonl            | CODEX_HOME
copilot     | GitHub Copilot CLI | ~/.copilot/session-state/<session-id>/events.jsonl                                             | COPILOT_HOME
dsh         | DeepSeek Harness   | ~/.dsh/sessions/<cwd>/<session-id>/session.v4.jsonl.zstd                                       | DSH_HOME
dim         | DimCode            | ~/.dimcode/v2/dimcode.sqlite                                                                   | DIMCODE_HOME
gemini-cli  | Gemini CLI         | ~/.gemini/tmp/**/chats/*.jsonl                                                                 | GEMINI_CLI_HOME
goose       | Goose              | ~/.local/share/goose/sessions/sessions.db                                                      | GOOSE_PATH_ROOT, XDG_DATA_HOME
grok        | Grok Build         | ~/.grok/sessions/<cwd>/<session-id>/                                                           | GROK_HOME
kilo        | Kilo CLI           | ~/.local/share/kilo/kilo.db                                                                    | XDG_DATA_HOME
kimi        | Kimi Code          | ~/.kimi-code/sessions/<work-dir>/<session-id>/agents/main/wire.jsonl                           | KIMI_CODE_HOME
opencode    | OpenCode           | ~/.local/share/opencode/opencode.db                                                            | XDG_DATA_HOME
pi          | Pi                 | ~/.pi/agent/sessions/<cwd>/<time>_<id>.jsonl                                                   | PI_CODING_AGENT_DIR
qoder       | Qoder CLI          | ~/.qoder/projects/<cwd>/<session-id>.jsonl                                                     | QODER_CONFIG_DIR
qwen-code   | Qwen Code          | ~/.qwen/projects/<cwd>/chats/<session-id>.jsonl                                                | QWEN_HOME
zcode       | ZCode              | ~/.zcode/cli/db/db.sqlite                                                                      | ZCODE_STORAGE_DIR
`;

export const AGENTS = SPEC.trim()
  .split("\n")
  .map((line) => {
    const [id, name, paths, home] = line.split("|").map((s) => s.trim());
    return { id: id!, name: name!, paths: paths!.split(", "), home: home!.split(", ") };
  });
