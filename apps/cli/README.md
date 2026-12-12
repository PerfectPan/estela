# @rivus/estela

A local viewer for agent sessions: every request, what the model saw, and what it cost. It lists the sessions of Antigravity CLI, Auggie CLI, Claude Code, Cline CLI, Codex, DeepSeek Harness, DimCode, Gemini CLI, GitHub Copilot CLI, Goose, Grok Build, Kilo CLI, Kimi Code, OpenCode, Pi, Qoder CLI, Qwen Code, and ZCode on this machine, opens one in a workspace in your browser, and rebuilds the context the model received at any event. Anything a log does not record is shown as `unavailable`, never estimated.

Requires Node.js 24 or later.

```sh
npx @rivus/estela                          # session browser in your browser
npx @rivus/estela <session>                # open one session's workspace
npx @rivus/estela --no-content-index       # search only titles and your own prompts
npx @rivus/estela --pick                   # pick a session in the terminal
npx @rivus/estela build <session> --out-dir report      # one redacted index.html
npx @rivus/estela export-atif <session> --out run.json  # ATIF v1.8 trajectory
npx @rivus/estela export-otlp <session> --out run.json  # OTLP/JSON trace request
npx @rivus/estela mcp                      # MCP tools over every session, on stdio
npx @rivus/estela mcp <session>            # MCP tools over one session
```

`<session>` is a session file, `path#sessionId`, or a canonical Estela JSON trace. `estela --help` and `estela <command> --help` list every option.

The server binds `localhost`. The session browser searches titles, your prompts, replies, recorded reasoning and tool results. Open a content match to go to that event.

The cache at `$XDG_CACHE_HOME/rivus-estela/` (default `~/.cache/rivus-estela/`) stores titles, paths, numbers and up to 200 prompts per session without redaction. Browser searches add up to 32 KiB of redacted event text per session. Use `--no-content-index` to skip that text or `--no-index` to skip the whole cache. Neither deletes existing data.

Search excerpts, reports and MCP results always redact home directories, known token shapes and labelled credentials. File contents and unrecognized secrets can remain. Read a report before sharing it.

- User guide: https://github.com/PerfectPan/estela/blob/main/docs/guide/README.md
- Supported agents and what each records: https://github.com/PerfectPan/estela/blob/main/docs/guide/supported-agents.md
- MCP setup for Claude Code, Codex, and Gemini CLI, and the agent skill: https://github.com/PerfectPan/estela/blob/main/docs/guide/mcp.md
- Privacy and redaction: https://github.com/PerfectPan/estela/blob/main/docs/guide/privacy.md
- Public interface and compatibility: https://github.com/PerfectPan/estela/blob/main/docs/reference/public-interface.md

_Estela_ is Spanish for a wake: the trail a ship leaves on the water. A session log is the trail an agent leaves behind, and Estela reads it.

Licenses of the bundled third-party code: `dist/THIRD-PARTY-NOTICES.txt`.

Source and issues: https://github.com/PerfectPan/estela
